import {
  DEFAULT_ROOM_SETTINGS,
  generateRoomCode,
  type ErrorCode,
  type RoomSettings,
  type ServerMessage,
} from '@codeshare/shared'
import { deriveMemberId, randomToken, sha256Hex } from '../crypto'
import type { Logger } from '../log'
import { isOnline, type Connection, type Member, type Room } from './types'
import { isHost, memberViewFor, toRoomView } from './views'

export type Result = { ok: true } | { ok: false; code: ErrorCode; message: string }

const RECENTLY_DELETED_MS = 60 * 60_000

/** Lifecycle hooks other services (tabs, collab) subscribe to. */
export interface RoomEvents {
  /** A member's first connection arrived (joined, or came back). */
  memberOnline: Set<(room: Room, member: Member) => void>
  /** A member's last connection closed; they may still come back. */
  memberOffline: Set<(room: Room, member: Member) => void>
  /** A member left the room for good. */
  memberRemoved: Set<(room: Room, member: Member) => void>
  /** The room is gone (deleted or idle). */
  roomDestroyed: Set<(room: Room) => void>
}

export interface RoomManagerOptions {
  maxRooms: number
  roomIdleTtlMs: number
  logger: Logger
  now?: () => number
}

/** Owns all rooms (in memory only) and the membership side of the control protocol. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>()
  /** code → deletion time. Stops stale clients from resurrecting a room via restore. */
  private readonly recentlyDeleted = new Map<string, number>()
  private readonly now: () => number
  readonly events: RoomEvents = {
    memberOnline: new Set(),
    memberOffline: new Set(),
    memberRemoved: new Set(),
    roomDestroyed: new Set(),
  }

  constructor(private readonly opts: RoomManagerOptions) {
    this.now = opts.now ?? Date.now
  }

  get roomCount(): number {
    return this.rooms.size
  }

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code)
  }

  /** The room and member a connection currently belongs to. */
  contextOf(conn: Connection): { room: Room; member: Member } | undefined {
    if (conn.roomCode === undefined || conn.clientId === undefined) return undefined
    const room = this.rooms.get(conn.roomCode)
    const member = room?.members.get(conn.clientId)
    return room && member ? { room, member } : undefined
  }

  isRecentlyDeleted(code: string): boolean {
    this.pruneRecentlyDeleted()
    return this.recentlyDeleted.has(code)
  }

  // -------------------------------------------------------------------------
  // Create / join / leave
  // -------------------------------------------------------------------------

  create(conn: Connection, input: Partial<RoomSettings> | undefined): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    if (this.rooms.size >= this.opts.maxRooms) {
      return {
        ok: false,
        code: 'max_rooms',
        message: 'The server is at capacity right now. Please try again in a few minutes.',
      }
    }
    this.leaveCurrentRoom(conn)

    const code = this.newCode()
    const hostSecret = randomToken()
    const settings: RoomSettings = {
      ...structuredClone(DEFAULT_ROOM_SETTINGS),
      ...input,
      exportPolicy: structuredClone(input?.exportPolicy ?? DEFAULT_ROOM_SETTINGS.exportPolicy),
    }
    const room: Room = {
      code,
      createdAt: this.now(),
      hostClientId: conn.clientId,
      hostSecretHash: sha256Hex(hostSecret),
      settings,
      members: new Map(),
      blocked: { clientIds: new Set(), ips: new Set() },
      sessions: new Map(),
      messages: [],
      messageIndex: new Map(),
      tombstones: new Set(),
      tabs: new Map(),
      idleTimer: undefined,
    }
    this.rooms.set(code, room)
    this.opts.logger.event('room.created', { rooms: this.rooms.size })

    const member = this.addMember(room, conn)
    this.attach(room, member, conn, { hostSecret, isNew: true })
    return { ok: true }
  }

  join(conn: Connection, code: string, sessionToken: string | undefined): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    const room = this.rooms.get(code)
    if (!room) return { ok: false, code: 'not_found', message: 'Room not found.' }

    const clientId = conn.clientId
    if (room.blocked.clientIds.has(clientId) || room.blocked.ips.has(conn.ip)) {
      return { ok: false, code: 'blocked', message: 'You were removed from this room.' }
    }

    if (conn.roomCode === code) {
      // Already in this room on this socket: just resend the state.
      const member = room.members.get(clientId)
      if (member) {
        conn.send({
          type: 'room:joined',
          state: toRoomView(room, member),
          sessionToken: this.tokenFor(room, clientId, sessionToken),
        })
        return { ok: true }
      }
    }
    this.leaveCurrentRoom(conn)

    const existing = room.members.get(clientId)
    const alreadyOnline = existing !== undefined && isOnline(existing)
    if (!alreadyOnline && this.onlineCount(room) >= room.settings.maxParticipants) {
      return { ok: false, code: 'full', message: 'This room is full.' }
    }

    // TODO(phase 4): joinMode 'ask' → pending join request unless a valid sessionToken is given.
    const member = existing ?? this.addMember(room, conn)
    this.attach(room, member, conn, { sessionToken, isNew: existing === undefined })
    return { ok: true }
  }

  /**
   * Explicit leave from one socket. If that was the member's last connection, the member leaves
   * the room. (Host leave/transfer semantics arrive in phase 4; until then the host stays a member.)
   */
  leave(conn: Connection): void {
    this.leaveCurrentRoom(conn)
  }

  /** The socket closed (refresh, network loss, …). The member stays, marked offline. */
  disconnect(conn: Connection): void {
    const room = conn.roomCode !== undefined ? this.rooms.get(conn.roomCode) : undefined
    conn.roomCode = undefined
    if (!room || conn.clientId === undefined) return
    const member = room.members.get(conn.clientId)
    if (!member || !member.connections.delete(conn)) return
    if (!isOnline(member)) {
      member.lastSeen = this.now()
      this.broadcastMemberUpdate(room, member)
      for (const fn of this.events.memberOffline) fn(room, member)
    }
    this.scheduleIdleIfEmpty(room)
  }

  rename(conn: Connection, name: string): void {
    conn.name = name
    const room = conn.roomCode !== undefined ? this.rooms.get(conn.roomCode) : undefined
    if (!room || conn.clientId === undefined) return
    const member = room.members.get(conn.clientId)
    if (!member) return
    member.name = name
    this.broadcastMemberUpdate(room, member)
  }

  /** Destroys a room and frees its code (kept as "recently deleted" for an hour). */
  destroy(code: string, reason: string): void {
    const room = this.rooms.get(code)
    if (!room) return
    if (room.idleTimer) clearTimeout(room.idleTimer)
    for (const member of room.members.values()) {
      for (const c of member.connections) c.roomCode = undefined
    }
    this.rooms.delete(code)
    this.recentlyDeleted.set(code, this.now())
    for (const fn of this.events.roomDestroyed) fn(room)
    this.opts.logger.event('room.destroyed', { reason, rooms: this.rooms.size })
  }

  /** Clears all timers (server shutdown / tests). */
  dispose(): void {
    for (const room of this.rooms.values()) {
      if (room.idleTimer) clearTimeout(room.idleTimer)
      for (const fn of this.events.roomDestroyed) fn(room)
    }
    this.rooms.clear()
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private addMember(room: Room, conn: Connection): Member {
    const clientId = conn.clientId as string
    const now = this.now()
    const member: Member = {
      clientId,
      memberId: deriveMemberId(room.code, clientId),
      name: conn.name ?? 'Anonymous',
      deviceLabel: conn.deviceLabel,
      ip: conn.ip,
      joinedAt: now,
      lastSeen: now,
      connections: new Set(),
    }
    room.members.set(clientId, member)
    return member
  }

  private attach(
    room: Room,
    member: Member,
    conn: Connection,
    opts: { hostSecret?: string; sessionToken?: string | undefined; isNew?: boolean },
  ): void {
    const wasOnline = isOnline(member)
    member.connections.add(conn)
    member.name = conn.name ?? member.name
    member.deviceLabel = conn.deviceLabel
    member.ip = conn.ip
    member.lastSeen = this.now()
    conn.roomCode = room.code
    if (room.idleTimer) {
      clearTimeout(room.idleTimer)
      room.idleTimer = undefined
    }

    conn.send({
      type: 'room:joined',
      state: toRoomView(room, member),
      sessionToken: this.tokenFor(room, member.clientId, opts.sessionToken),
      ...(opts.hostSecret !== undefined ? { hostSecret: opts.hostSecret } : {}),
    })

    if (opts.isNew) {
      this.broadcast(
        room,
        (viewer) => ({ type: 'member:joined', member: memberViewFor(room, member, viewer) }),
        conn,
      )
    } else {
      this.broadcastMemberUpdate(room, member, conn)
    }
    if (!wasOnline) for (const fn of this.events.memberOnline) fn(room, member)
    this.opts.logger.event('room.joined', { members: room.members.size, multiTab: wasOnline })
  }

  private leaveCurrentRoom(conn: Connection): void {
    const room = conn.roomCode !== undefined ? this.rooms.get(conn.roomCode) : undefined
    conn.roomCode = undefined
    if (!room || conn.clientId === undefined) return
    const member = room.members.get(conn.clientId)
    if (!member || !member.connections.delete(conn)) return

    if (isOnline(member)) return // other tabs of the same device are still here

    member.lastSeen = this.now()
    for (const fn of this.events.memberOffline) fn(room, member)
    if (isHost(room, member)) {
      // Phase 4 handles host hand-over; for now the host stays listed as offline.
      this.broadcastMemberUpdate(room, member)
    } else {
      room.members.delete(member.clientId)
      for (const [token, clientId] of room.sessions) {
        if (clientId === member.clientId) room.sessions.delete(token)
      }
      this.broadcast(room, () => ({ type: 'member:left', memberId: member.memberId }))
      for (const fn of this.events.memberRemoved) fn(room, member)
    }
    this.scheduleIdleIfEmpty(room)
  }

  private tokenFor(room: Room, clientId: string, presented: string | undefined): string {
    if (presented !== undefined && room.sessions.get(presented) === clientId) return presented
    const token = randomToken()
    room.sessions.set(token, clientId)
    return token
  }

  private onlineCount(room: Room): number {
    let n = 0
    for (const m of room.members.values()) if (isOnline(m)) n++
    return n
  }

  private scheduleIdleIfEmpty(room: Room): void {
    if (this.onlineCount(room) > 0 || room.idleTimer) return
    room.idleTimer = setTimeout(() => {
      room.idleTimer = undefined
      if (this.onlineCount(room) === 0) this.destroy(room.code, 'idle')
    }, this.opts.roomIdleTtlMs)
    room.idleTimer.unref()
  }

  private broadcastMemberUpdate(room: Room, member: Member, except?: Connection): void {
    this.broadcast(
      room,
      (viewer) => ({ type: 'member:updated', member: memberViewFor(room, member, viewer) }),
      except,
    )
  }

  /**
   * Sends a per-recipient message to every live connection in the room. `build` may return null
   * to skip a viewer.
   */
  broadcast(
    room: Room,
    build: (viewer: Member) => ServerMessage | null,
    except?: Connection,
  ): void {
    for (const viewer of room.members.values()) {
      if (viewer.connections.size === 0) continue
      const msg = build(viewer)
      if (msg === null) continue
      for (const c of viewer.connections) if (c !== except) c.send(msg)
    }
  }

  private newCode(): string {
    this.pruneRecentlyDeleted()
    for (;;) {
      const code = generateRoomCode()
      if (!this.rooms.has(code) && !this.recentlyDeleted.has(code)) return code
    }
  }

  private pruneRecentlyDeleted(): void {
    const cutoff = this.now() - RECENTLY_DELETED_MS
    for (const [code, at] of this.recentlyDeleted)
      if (at < cutoff) this.recentlyDeleted.delete(code)
  }
}

function helloRequired(): Result {
  return { ok: false, code: 'hello_required', message: 'Send hello first.' }
}
