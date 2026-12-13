import { randomBytes } from 'node:crypto'
import {
  DEFAULT_ROOM_SETTINGS,
  HOST_TRANSFER_DELAY_MS,
  JOIN_REQUEST_TTL_MS,
  generateRoomCode,
  type ErrorCode,
  type RoomSettings,
  type ServerMessage,
} from '@codeshare/shared'
import type { RateLimitConfig } from '../config'
import { deriveMemberId, randomToken, sha256Hex } from '../crypto'
import type { Logger } from '../log'
import { RateLimiter } from '../rateLimit'
import { isOnline, type Connection, type JoinRequest, type Member, type Room } from './types'
import { isHost, memberViewFor, toHostChangeView, toJoinRequestView, toRoomView } from './views'

export type Result = { ok: true } | { ok: false; code: ErrorCode; message: string }

const RECENTLY_DELETED_MS = 60 * 60_000
const ok: Result = { ok: true }
const notInRoom: Result = { ok: false, code: 'not_in_room', message: 'Join a room first.' }

/** Why the host role moved. */
export type HostChangeReason =
  /** The host picked someone. */
  | 'transfer'
  /** The host clicked Leave. */
  | 'left'
  /** The host was offline for HOST_TRANSFER_DELAY_MS. */
  | 'timeout'
  /** Nobody was online when the host went; this is the first member back. */
  | 'vacant'

/** Lifecycle hooks other services (tabs, collab, chat) subscribe to. */
export interface RoomEvents {
  /** A member's first connection arrived (joined, or came back). */
  memberOnline: Set<(room: Room, member: Member) => void>
  /** A member's last connection closed; they may still come back. */
  memberOffline: Set<(room: Room, member: Member) => void>
  /** A member left the room for good (left, or was removed). */
  memberRemoved: Set<(room: Room, member: Member) => void>
  /** The host role moved to `host`. `previous` may no longer be a member. */
  hostChanged: Set<
    (room: Room, host: Member, previous: Member | undefined, reason: HostChangeReason) => void
  >
  /** The room is gone (deleted or idle). */
  roomDestroyed: Set<(room: Room) => void>
}

export interface RoomManagerOptions {
  maxRooms: number
  roomIdleTtlMs: number
  logger: Logger
  /** Host hand-over delay after the host disconnects (§6). */
  hostTransferDelayMs?: number
  /** Lifetime of an `ask`-mode join request (§5). */
  joinRequestTtlMs?: number
  /** Join requests per IP (§5). */
  joinRequestLimit?: RateLimitConfig
  now?: () => number
}

/** Owns all rooms (in memory only) and the membership side of the control protocol. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>()
  /** code → deletion time. Stops stale clients from resurrecting a room via restore. */
  private readonly recentlyDeleted = new Map<string, number>()
  private readonly now: () => number
  private readonly hostTransferDelayMs: number
  private readonly joinRequestTtlMs: number
  private readonly requestLimiter: RateLimiter
  readonly events: RoomEvents = {
    memberOnline: new Set(),
    memberOffline: new Set(),
    memberRemoved: new Set(),
    hostChanged: new Set(),
    roomDestroyed: new Set(),
  }

  constructor(private readonly opts: RoomManagerOptions) {
    this.now = opts.now ?? Date.now
    this.hostTransferDelayMs = opts.hostTransferDelayMs ?? HOST_TRANSFER_DELAY_MS
    this.joinRequestTtlMs = opts.joinRequestTtlMs ?? JOIN_REQUEST_TTL_MS
    this.requestLimiter = new RateLimiter(
      opts.joinRequestLimit ?? { limit: 5, windowMs: 60_000 },
      this.now,
    )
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

  /** Drops expired rate-limit entries. Called periodically. */
  sweep(): void {
    this.requestLimiter.sweep()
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
    this.cancelRequest(conn)
    this.leaveCurrentRoom(conn)

    const code = this.newCode()
    const hostSecret = randomToken()
    const room: Room = {
      code,
      createdAt: this.now(),
      hostClientId: conn.clientId,
      hostSecretHash: sha256Hex(hostSecret),
      settings: mergeSettings(DEFAULT_ROOM_SETTINGS, input),
      members: new Map(),
      blocked: { clientIds: new Set(), ips: new Set() },
      sessions: new Map(),
      messages: [],
      messageIndex: new Map(),
      tombstones: new Set(),
      tabs: new Map(),
      joinRequests: new Map(),
      idleTimer: undefined,
      hostTransferTimer: undefined,
      hostVacant: false,
    }
    this.rooms.set(code, room)
    this.opts.logger.event('room.created', { rooms: this.rooms.size })

    const member = this.addMember(room, conn)
    this.attach(room, member, conn, { hostSecret, isNew: true })
    return ok
  }

  join(conn: Connection, code: string, sessionToken: string | undefined): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    const room = this.rooms.get(code)
    if (!room) return { ok: false, code: 'not_found', message: 'Room not found.' }

    const clientId = conn.clientId
    const existing = room.members.get(clientId)
    // An IP block only stops newcomers: members already in the room from that network stay.
    if (
      room.blocked.clientIds.has(clientId) ||
      (existing === undefined && room.blocked.ips.has(conn.ip))
    ) {
      return { ok: false, code: 'blocked', message: 'You were removed from this room.' }
    }

    if (conn.roomCode === code && existing) {
      // Already in this room on this socket: just resend the state.
      conn.send({
        type: 'room:joined',
        state: toRoomView(room, existing),
        sessionToken: this.tokenFor(room, clientId, sessionToken),
      })
      return ok
    }
    this.cancelRequest(conn)
    this.leaveCurrentRoom(conn)

    const alreadyOnline = existing !== undefined && isOnline(existing)
    if (!alreadyOnline && this.onlineCount(room) >= room.settings.maxParticipants) {
      return { ok: false, code: 'full', message: 'This room is full.' }
    }

    // Members coming back (refresh, reconnect, second tab) never need approval.
    if (existing === undefined && room.settings.joinMode === 'ask') {
      return this.requestToJoin(room, conn)
    }

    const member = existing ?? this.addMember(room, conn)
    this.attach(room, member, conn, { sessionToken, isNew: existing === undefined })
    return ok
  }

  /** Explicit leave (or giving up on a pending join request) from one socket. */
  leave(conn: Connection): void {
    this.cancelRequest(conn)
    this.leaveCurrentRoom(conn)
  }

  /** The socket closed (refresh, network loss, …). The member stays, marked offline. */
  disconnect(conn: Connection): void {
    this.cancelRequest(conn)
    const room = conn.roomCode !== undefined ? this.rooms.get(conn.roomCode) : undefined
    conn.roomCode = undefined
    if (!room || conn.clientId === undefined) return
    const member = room.members.get(conn.clientId)
    if (!member || !member.connections.delete(conn)) return
    if (!isOnline(member)) {
      member.lastSeen = this.now()
      this.broadcastMemberUpdate(room, member)
      for (const fn of this.events.memberOffline) fn(room, member)
      if (isHost(room, member)) this.scheduleHostTransfer(room)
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

  // -------------------------------------------------------------------------
  // Join requests (`ask` mode, §5)
  // -------------------------------------------------------------------------

  /** The requester gave up waiting. */
  cancelJoinRequest(conn: Connection): void {
    this.cancelRequest(conn)
  }

  approve(conn: Connection, requestId: string): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const req = ctx.room.joinRequests.get(requestId)
    if (!req) return requestGone()
    return this.admit(ctx.room, req)
  }

  deny(conn: Connection, requestId: string): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const req = ctx.room.joinRequests.get(requestId)
    if (!req) return requestGone()
    this.resolveRequest(ctx.room, req, 'denied')
    return ok
  }

  // -------------------------------------------------------------------------
  // Host actions (§6)
  // -------------------------------------------------------------------------

  /** Removes a member for the rest of the room's life; optionally blocks their IP too. */
  remove(conn: Connection, memberId: string, blockIp: boolean): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const { room, member: host } = ctx
    const target = findByMemberId(room, memberId)
    if (!target) return memberGone()
    if (target === host) {
      return {
        ok: false,
        code: 'forbidden',
        message: "You can't remove yourself. Make someone else host, or leave the room.",
      }
    }

    room.blocked.clientIds.add(target.clientId)
    if (blockIp) room.blocked.ips.add(target.ip)
    // Pending requests from the same device (or the blocked network) can't be approved any more.
    for (const req of [...room.joinRequests.values()]) {
      if (req.clientId === target.clientId || (blockIp && req.ip === target.ip)) {
        this.resolveRequest(room, req, 'denied')
      }
    }

    const conns = [...target.connections]
    target.connections.clear()
    for (const c of conns) {
      c.roomCode = undefined
      c.send({ type: 'removed', code: room.code })
    }
    this.dropMember(room, target)
    this.opts.logger.event('member.removed', { blockIp, members: room.members.size })
    return ok
  }

  transferHost(conn: Connection, memberId: string): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const { room, member: host } = ctx
    const target = findByMemberId(room, memberId)
    if (!target) return memberGone()
    if (target === host) return ok
    if (!isOnline(target)) {
      return {
        ok: false,
        code: 'forbidden',
        message: `${target.name} is offline. Pick someone who is online.`,
      }
    }
    this.setHost(room, target, host, 'transfer')
    return ok
  }

  updateSettings(conn: Connection, input: Partial<RoomSettings>): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const { room } = ctx
    // Lowering the limit below the current head count removes nobody; it only stops new joins.
    room.settings = mergeSettings(room.settings, input)
    const settings = room.settings
    this.broadcast(room, () => ({ type: 'room:settings', settings: structuredClone(settings) }))
    this.opts.logger.event('room.settings', {})

    // Switching to "join instantly" lets in everyone who was waiting, while there's room.
    if (settings.joinMode === 'auto') {
      for (const req of [...room.joinRequests.values()]) {
        if (!this.admit(room, req).ok) break
      }
    }
    return ok
  }

  deleteRoom(conn: Connection): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const { room } = ctx
    this.broadcast(room, () => ({ type: 'room:ended', code: room.code }))
    this.destroy(room.code, 'deleted')
    return ok
  }

  /** Destroys a room and frees its code (kept as "recently deleted" for an hour). */
  destroy(code: string, reason: string): void {
    const room = this.rooms.get(code)
    if (!room) return
    this.clearTimers(room)
    for (const req of room.joinRequests.values()) {
      if (req.conn.pendingRequest?.requestId === req.requestId) req.conn.pendingRequest = undefined
      req.conn.send({ type: 'room:ended', code })
    }
    room.joinRequests.clear()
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
      this.clearTimers(room)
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

    let hostSecret = opts.hostSecret
    let tookOver: Member | undefined
    if (isHost(room, member)) {
      // The host is back in time: no hand-over.
      clearHostTimer(room)
      room.hostVacant = false
    } else if (room.hostVacant) {
      tookOver = room.members.get(room.hostClientId)
      hostSecret = this.assignHost(room, member)
    }

    conn.send({
      type: 'room:joined',
      state: toRoomView(room, member),
      sessionToken: this.tokenFor(room, member.clientId, opts.sessionToken),
      ...(hostSecret !== undefined ? { hostSecret } : {}),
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
    if (hostSecret !== undefined && opts.hostSecret === undefined) {
      this.announceHost(room, member, tookOver, 'vacant', conn)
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
    const wasHost = isHost(room, member)
    this.dropMember(room, member)
    // An explicit leave hands the host role over at once; there's nothing to wait for.
    if (wasHost) this.handOver(room, member, 'left')
    this.scheduleIdleIfEmpty(room)
  }

  /** Deletes a member and their sessions, and tells everyone. */
  private dropMember(room: Room, member: Member): void {
    room.members.delete(member.clientId)
    for (const [token, clientId] of room.sessions) {
      if (clientId === member.clientId) room.sessions.delete(token)
    }
    this.broadcast(room, () => ({ type: 'member:left', memberId: member.memberId }))
    for (const fn of this.events.memberRemoved) fn(room, member)
  }

  private requestToJoin(room: Room, conn: Connection): Result {
    if (!this.requestLimiter.tryHit(conn.ip)) {
      return {
        ok: false,
        code: 'rate_limited',
        message: 'Too many join requests. Try again in a minute.',
      }
    }
    const now = this.now()
    const req: JoinRequest = {
      requestId: randomBytes(12).toString('base64url'),
      conn,
      clientId: conn.clientId as string,
      name: conn.name ?? 'Anonymous',
      deviceLabel: conn.deviceLabel,
      ip: conn.ip,
      createdAt: now,
      expiresAt: now + this.joinRequestTtlMs,
      timer: undefined,
    }
    req.timer = setTimeout(() => {
      req.timer = undefined
      if (room.joinRequests.get(req.requestId) === req) this.resolveRequest(room, req, 'expired')
    }, this.joinRequestTtlMs)
    req.timer.unref()
    room.joinRequests.set(req.requestId, req)
    conn.pendingRequest = { roomCode: room.code, requestId: req.requestId }

    conn.send({ type: 'room:waiting', code: room.code, requestId: req.requestId })
    this.sendToHost(room, { type: 'join:request', request: toJoinRequestView(req) })
    this.opts.logger.event('join.requested', { pending: room.joinRequests.size })
    return ok
  }

  /** Lets a waiting requester in (host approval, or the room switched to "join instantly"). */
  private admit(room: Room, req: JoinRequest): Result {
    if (room.blocked.clientIds.has(req.clientId) || room.blocked.ips.has(req.ip)) {
      this.resolveRequest(room, req, 'denied')
      return ok
    }
    const existing = room.members.get(req.clientId)
    if (
      !(existing && isOnline(existing)) &&
      this.onlineCount(room) >= room.settings.maxParticipants
    ) {
      return {
        ok: false,
        code: 'full',
        message: 'The room is full. Raise the participant limit first.',
      }
    }
    this.resolveRequest(room, req, 'approved')
    const member = existing ?? this.addMember(room, req.conn)
    this.attach(room, member, req.conn, { isNew: existing === undefined })
    // Other tabs of the same device waiting on this room are members now too.
    for (const other of [...room.joinRequests.values()]) {
      if (other.clientId !== req.clientId) continue
      this.resolveRequest(room, other, 'approved')
      this.attach(room, member, other.conn, {})
    }
    this.opts.logger.event('join.approved', { members: room.members.size })
    return ok
  }

  private resolveRequest(
    room: Room,
    req: JoinRequest,
    outcome: 'approved' | 'denied' | 'expired' | 'cancelled',
  ): void {
    if (req.timer) clearTimeout(req.timer)
    req.timer = undefined
    room.joinRequests.delete(req.requestId)
    if (req.conn.pendingRequest?.requestId === req.requestId) req.conn.pendingRequest = undefined
    this.sendToHost(room, { type: 'join:request:resolved', requestId: req.requestId })
    if (outcome === 'denied' || outcome === 'expired') {
      req.conn.send({ type: 'room:denied', code: room.code, reason: outcome })
    }
  }

  private cancelRequest(conn: Connection): void {
    const pending = conn.pendingRequest
    if (!pending) return
    conn.pendingRequest = undefined
    const room = this.rooms.get(pending.roomCode)
    const req = room?.joinRequests.get(pending.requestId)
    if (room && req) this.resolveRequest(room, req, 'cancelled')
  }

  private hostContext(
    conn: Connection,
  ): { ok: true; room: Room; member: Member } | { ok: false; result: Result } {
    const ctx = this.contextOf(conn)
    if (!ctx) return { ok: false, result: notInRoom }
    if (!isHost(ctx.room, ctx.member)) {
      return {
        ok: false,
        result: { ok: false, code: 'forbidden', message: 'Only the host can do that.' },
      }
    }
    return { ok: true, ...ctx }
  }

  private scheduleHostTransfer(room: Room): void {
    if (room.hostTransferTimer) return
    room.hostTransferTimer = setTimeout(() => {
      room.hostTransferTimer = undefined
      const host = room.members.get(room.hostClientId)
      if (host && isOnline(host)) return
      this.handOver(room, host, 'timeout')
    }, this.hostTransferDelayMs)
    room.hostTransferTimer.unref()
  }

  /**
   * Gives the host role to the online member who has been here longest. If nobody is online, the
   * next member to come back takes it (see `attach`).
   */
  private handOver(room: Room, previous: Member | undefined, reason: HostChangeReason): void {
    let next: Member | undefined
    for (const m of room.members.values()) {
      if (m === previous || !isOnline(m)) continue
      if (!next || m.joinedAt < next.joinedAt) next = m
    }
    if (next) {
      this.setHost(room, next, previous, reason)
    } else {
      clearHostTimer(room)
      room.hostVacant = true
    }
  }

  /** Makes `host` the host and returns their new host secret. */
  private assignHost(room: Room, host: Member): string {
    clearHostTimer(room)
    room.hostVacant = false
    room.hostClientId = host.clientId
    const secret = randomToken()
    room.hostSecretHash = sha256Hex(secret)
    return secret
  }

  private setHost(
    room: Room,
    host: Member,
    previous: Member | undefined,
    reason: HostChangeReason,
  ): void {
    const secret = this.assignHost(room, host)
    this.announceHost(room, host, previous, reason, undefined, secret)
  }

  /**
   * Tells everyone who the host is now. Each viewer gets their own copy: only the new host's has
   * IPs, the join requests and the new secret.
   */
  private announceHost(
    room: Room,
    host: Member,
    previous: Member | undefined,
    reason: HostChangeReason,
    except: Connection | undefined,
    secret?: string,
  ): void {
    this.broadcast(
      room,
      (viewer) => {
        // The new host joining via `attach` already got the secret in `room:joined`.
        if (viewer === host && secret === undefined) return null
        return {
          type: 'host:changed',
          hostMemberId: host.memberId,
          view: toHostChangeView(room, viewer, secret ?? ''),
        }
      },
      except,
    )
    for (const fn of this.events.hostChanged) fn(room, host, previous, reason)
    this.opts.logger.event('host.changed', { reason })
  }

  private sendToHost(room: Room, msg: ServerMessage): void {
    const host = room.members.get(room.hostClientId)
    if (host) for (const c of host.connections) c.send(msg)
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

  private clearTimers(room: Room): void {
    if (room.idleTimer) clearTimeout(room.idleTimer)
    room.idleTimer = undefined
    clearHostTimer(room)
    for (const req of room.joinRequests.values()) {
      if (req.timer) clearTimeout(req.timer)
      req.timer = undefined
    }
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

function mergeSettings(base: RoomSettings, input: Partial<RoomSettings> | undefined): RoomSettings {
  return {
    ...structuredClone(base),
    ...input,
    exportPolicy: structuredClone(input?.exportPolicy ?? base.exportPolicy),
  }
}

function findByMemberId(room: Room, memberId: string): Member | undefined {
  for (const m of room.members.values()) if (m.memberId === memberId) return m
  return undefined
}

function clearHostTimer(room: Room): void {
  if (room.hostTransferTimer) clearTimeout(room.hostTransferTimer)
  room.hostTransferTimer = undefined
}

function helloRequired(): Result {
  return { ok: false, code: 'hello_required', message: 'Send hello first.' }
}

function requestGone(): Result {
  return { ok: false, code: 'not_found', message: 'That request is no longer pending.' }
}

function memberGone(): Result {
  return { ok: false, code: 'not_found', message: 'That person is no longer in the room.' }
}
