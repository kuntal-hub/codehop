import { randomBytes } from 'node:crypto'
import {
  DEFAULT_ROOM_SETTINGS,
  HOST_TRANSFER_DELAY_MS,
  JOIN_REQUEST_TTL_MS,
  generateRoomCode,
  type ErrorCode,
  type RestoreSnapshot,
  type RoomSettings,
  type ServerMessage,
  type TabMeta,
} from '@codehop/shared'
import type { RateLimitConfig } from '../config'
import { deriveMemberId, hostSecretFor, randomToken, verifyHostSecret } from '../crypto'
import type { Logger } from '../log'
import { RateLimiter } from '../rateLimit'
import { isOnline, type Connection, type JoinRequest, type Member, type Room } from './types'
import {
  isHost,
  memberViewFor,
  toBlocklist,
  toHostChangeView,
  toJoinRequestView,
  toRoomView,
} from './views'

export type Result = { ok: true } | { ok: false; code: ErrorCode; message: string }

const RECENTLY_DELETED_MS = 60 * 60_000
/** How long after creating a room from an export its chat history may be imported. */
export const IMPORT_WINDOW_MS = 60_000
const ok: Result = { ok: true }
const notInRoom: Result = { ok: false, code: 'not_in_room', message: 'Join a room first.' }
const notFound: Result = { ok: false, code: 'not_found', message: 'Room not found.' }

/**
 * Host of a restored room whose snapshots named nobody we can trust yet. A valid memberId shape
 * that no real member can have (real ones are base64url of a SHA-256 prefix).
 */
export const NO_HOST = 'no-host_________'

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
  /** After a server restart, the host came back with a valid host secret. */
  | 'restored'

/** Lifecycle hooks other services (tabs, collab, chat) subscribe to. */
export interface RoomEvents {
  /** A member's first connection arrived (joined, or came back). */
  memberOnline: Set<(room: Room, member: Member) => void>
  /** A member's last connection closed; they may still come back. */
  memberOffline: Set<(room: Room, member: Member) => void>
  /** A member left the room for good (left, or was removed). */
  memberRemoved: Set<(room: Room, member: Member) => void>
  /**
   * One connection stopped being in the room: its socket closed, it left (other tabs of the
   * member may remain), it was removed, or the room is gone. Fired once per connection, after
   * it has left `member.connections`.
   */
  connectionRemoved: Set<(room: Room, member: Member, conn: Connection) => void>
  /** The host role moved to `host`. `previous` may no longer be a member. */
  hostChanged: Set<
    (room: Room, host: Member, previous: Member | undefined, reason: HostChangeReason) => void
  >
  /** The room's settings changed (host update, or a host restoring theirs). */
  settingsChanged: Set<(room: Room) => void>
  /** A restore snapshot listed these tabs (some may be new to the room). */
  tabsRestored: Set<(room: Room, tabs: TabMeta[]) => void>
  /** The room is gone (deleted or idle). */
  roomDestroyed: Set<(room: Room) => void>
}

export interface RoomManagerOptions {
  maxRooms: number
  roomIdleTtlMs: number
  logger: Logger
  /** Key for host secrets (§9). */
  hostSecretKey: string
  /** Rooms can be restored while the server's uptime is below this. */
  restoreWindowMs: number
  /** Milliseconds since the server (re)started. */
  uptimeMs: () => number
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
    connectionRemoved: new Set(),
    hostChanged: new Set(),
    settingsChanged: new Set(),
    tabsRestored: new Set(),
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
    const member = room?.members.get(deriveMemberId(conn.roomCode, conn.clientId))
    return room && member ? { room, member } : undefined
  }

  isRecentlyDeleted(code: string): boolean {
    this.pruneRecentlyDeleted()
    return this.recentlyDeleted.has(code)
  }

  /** Whether `room` still accepts restore snapshots (it was rebuilt after a restart, recently). */
  isRestoring(room: Room): boolean {
    return room.restoreUntil !== undefined && this.now() < room.restoreUntil
  }

  /** Drops expired rate-limit entries. Called periodically. */
  sweep(): void {
    this.requestLimiter.sweep()
  }

  // -------------------------------------------------------------------------
  // Create / join / leave
  // -------------------------------------------------------------------------

  create(conn: Connection, input: Partial<RoomSettings> | undefined, fromImport = false): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    if (this.rooms.size >= this.opts.maxRooms) return maxRooms()
    this.cancelRequest(conn)
    this.leaveCurrentRoom(conn)

    const code = this.newCode()
    const memberId = deriveMemberId(code, conn.clientId)
    const room = this.newRoom(code, this.now(), mergeSettings(DEFAULT_ROOM_SETTINGS, input))
    room.hostMemberId = memberId
    room.hostEpoch = 0
    if (fromImport) room.importUntil = this.now() + IMPORT_WINDOW_MS
    this.rooms.set(code, room)
    this.opts.logger.event('room.created', { rooms: this.rooms.size })

    const member = this.addMember(room, memberId, conn)
    this.attach(room, member, conn, { hostSecret: this.secretFor(room), isNew: true })
    return ok
  }

  /** `invited`: the host invited this person, so `ask` mode doesn't apply. */
  join(conn: Connection, code: string, sessionToken: string | undefined, invited = false): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    const room = this.rooms.get(code)
    if (!room) return notFound

    const memberId = deriveMemberId(code, conn.clientId)
    const existing = room.members.get(memberId)
    if (this.isBlocked(room, memberId, conn.ip, existing)) return blocked()

    if (conn.roomCode === code && existing) {
      // Already in this room on this socket: just resend the state.
      conn.send({
        type: 'room:joined',
        state: toRoomView(room, existing),
        sessionToken: this.tokenFor(room, memberId, sessionToken),
      })
      return ok
    }
    // Refused before leaving the current room: a full room must not cost someone (accepting an
    // invite, joining one of their people) the room they are in. Leaving another room doesn't
    // change this room's count.
    const alreadyOnline = existing !== undefined && isOnline(existing)
    if (!alreadyOnline && this.onlineCount(room) >= room.settings.maxParticipants) {
      return { ok: false, code: 'full', message: 'This room is full.' }
    }

    this.cancelRequest(conn)
    this.leaveCurrentRoom(conn)

    // Members coming back (refresh, reconnect, second tab) and invited people never need approval.
    if (existing === undefined && room.settings.joinMode === 'ask' && !invited) {
      return this.requestToJoin(room, conn, memberId)
    }

    const member = existing ?? this.addMember(room, memberId, conn)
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
    const ctx = this.contextOf(conn)
    conn.roomCode = undefined
    if (!ctx) return
    const { room, member } = ctx
    if (!member.connections.delete(conn)) return
    for (const fn of this.events.connectionRemoved) fn(room, member, conn)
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
    const ctx = this.contextOf(conn)
    if (!ctx) return
    ctx.member.name = name
    this.broadcastMemberUpdate(ctx.room, ctx.member)
  }

  // -------------------------------------------------------------------------
  // Restore after a server restart (§9)
  // -------------------------------------------------------------------------

  /**
   * Rebuilds a room from a client's snapshot, or merges the snapshot into a room another client
   * already rebuilt. A live room that wasn't restored is simply joined.
   */
  restore(conn: Connection, code: string, snap: RestoreSnapshot): Result {
    if (conn.clientId === undefined || conn.name === undefined) return helloRequired()
    const memberId = deriveMemberId(code, conn.clientId)
    let room = this.rooms.get(code)
    if (room && !this.isRestoring(room)) return this.join(conn, code, undefined)
    if (!room) {
      if (this.opts.uptimeMs() >= this.opts.restoreWindowMs || this.isRecentlyDeleted(code)) {
        return notFound
      }
      if (this.rooms.size >= this.opts.maxRooms) return maxRooms()
    }

    if (conn.roomCode !== code) {
      this.cancelRequest(conn)
      this.leaveCurrentRoom(conn)
    }
    room ??= this.createRestored(code, snap)
    this.mergeMembers(room, snap)
    for (const fn of this.events.tabsRestored) fn(room, snap.tabs)
    const claimed = this.claimHost(room, memberId, snap)

    const existing = room.members.get(memberId)
    if (this.isBlocked(room, memberId, conn.ip, existing)) return blocked()
    const member = existing ?? this.addMember(room, memberId, conn)
    this.attach(room, member, conn, {
      isNew: existing === undefined,
      ...(claimed && snap.hostSecret !== undefined ? { hostSecret: snap.hostSecret } : {}),
    })
    this.opts.logger.event('room.restored', { members: room.members.size, claimed })
    return ok
  }

  private createRestored(code: string, snap: RestoreSnapshot): Room {
    const room = this.newRoom(code, snap.createdAt, mergeSettings(snap.settings, undefined))
    room.restoreUntil = this.now() + Math.max(0, this.opts.restoreWindowMs - this.opts.uptimeMs())
    // No host until someone proves it with a host secret (`claimHost`). If nobody does before the
    // window closes, the longest-standing online member takes over, as with any vacant host.
    room.hostMemberId = NO_HOST
    room.hostEpoch = -1
    this.rooms.set(code, room)
    // No automatic hand-over while the host may still come back with their snapshot.
    this.scheduleHostTransfer(room)
    this.opts.logger.event('room.recreated', { rooms: this.rooms.size })
    return room
  }

  /** Members a snapshot knew about become offline members until they come back. */
  private mergeMembers(room: Room, snap: RestoreSnapshot): void {
    for (const m of snap.members) {
      if (room.members.has(m.memberId) || room.blocked.memberIds.has(m.memberId)) continue
      const member: Member = {
        memberId: m.memberId,
        name: m.name,
        deviceLabel: m.deviceLabel,
        ip: '',
        publicId: undefined,
        joinedAt: m.joinedAt,
        lastSeen: m.lastSeen,
        connections: new Set(),
      }
      room.members.set(m.memberId, member)
      this.broadcast(room, (viewer) => ({
        type: 'member:joined',
        member: memberViewFor(room, member, viewer),
      }))
    }
  }

  /**
   * A snapshot carrying a genuine host secret makes its sender the host, with their settings and
   * blocklist, unless someone with a newer secret already did. Returns whether it was accepted.
   */
  private claimHost(room: Room, memberId: string, snap: RestoreSnapshot): boolean {
    if (snap.hostSecret === undefined || !this.isRestoring(room)) return false
    const epoch = verifyHostSecret(this.opts.hostSecretKey, room.code, memberId, snap.hostSecret)
    if (epoch === null || epoch <= room.hostEpoch) return false

    const previousId = room.hostMemberId
    room.hostEpoch = epoch
    room.hostMemberId = memberId
    room.hostVacant = false
    clearHostTimer(room)
    room.settings = mergeSettings(snap.settings, undefined)
    room.blocked.memberIds.clear()
    room.blocked.ips.clear()
    for (const id of snap.blocked?.memberIds ?? []) room.blocked.memberIds.add(id)
    for (const ip of snap.blocked?.ips ?? []) room.blocked.ips.add(ip)
    const settings = room.settings
    this.broadcast(room, () => ({ type: 'room:settings', settings: structuredClone(settings) }))
    for (const fn of this.events.settingsChanged) fn(room)

    // Anyone on the restored blocklist who got in before the host came back is removed now.
    for (const m of [...room.members.values()]) {
      if (m.memberId === memberId) continue
      const ipBlocked = m.ip !== '' && room.blocked.ips.has(m.ip)
      if (room.blocked.memberIds.has(m.memberId) || ipBlocked) this.expel(room, m)
    }
    for (const req of [...room.joinRequests.values()]) {
      if (room.blocked.memberIds.has(req.memberId) || room.blocked.ips.has(req.ip)) {
        this.resolveRequest(room, req, 'denied')
      }
    }

    if (previousId !== memberId) {
      const host = room.members.get(memberId)
      if (host) this.announceHost(room, host, room.members.get(previousId), 'restored', undefined)
    }
    return true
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
    const target = room.members.get(memberId)
    if (!target) return memberGone()
    if (target === host) {
      return {
        ok: false,
        code: 'forbidden',
        message: "You can't remove yourself. Make someone else host, or leave the room.",
      }
    }

    room.blocked.memberIds.add(target.memberId)
    if (blockIp && target.ip !== '') room.blocked.ips.add(target.ip)
    // Pending requests from the same device (or the blocked network) can't be approved any more.
    for (const req of [...room.joinRequests.values()]) {
      if (req.memberId === target.memberId || (blockIp && req.ip === target.ip)) {
        this.resolveRequest(room, req, 'denied')
      }
    }
    this.expel(room, target)
    const blocked = toBlocklist(room)
    this.sendToHost(room, { type: 'room:blocklist', blocked })
    this.opts.logger.event('member.removed', { blockIp, members: room.members.size })
    return ok
  }

  transferHost(conn: Connection, memberId: string): Result {
    const ctx = this.hostContext(conn)
    if (!ctx.ok) return ctx.result
    const { room, member: host } = ctx
    const target = room.members.get(memberId)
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
    for (const fn of this.events.settingsChanged) fn(room)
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
    // The room is already unregistered, so listeners know not to message people about it.
    for (const member of room.members.values()) {
      for (const c of member.connections) {
        for (const fn of this.events.connectionRemoved) fn(room, member, c)
      }
    }
    for (const fn of this.events.roomDestroyed) fn(room)
    this.opts.logger.event('room.destroyed', { reason, rooms: this.rooms.size })
  }

  /** Forgets every room and timer (server shutdown, tests, and the test-only restart). */
  dispose(): void {
    for (const room of this.rooms.values()) {
      this.clearTimers(room)
      for (const fn of this.events.roomDestroyed) fn(room)
    }
    this.rooms.clear()
    this.recentlyDeleted.clear()
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private newRoom(code: string, createdAt: number, settings: RoomSettings): Room {
    return {
      code,
      createdAt,
      hostMemberId: NO_HOST,
      hostEpoch: 0,
      settings,
      members: new Map(),
      blocked: { memberIds: new Set(), ips: new Set() },
      sessions: new Map(),
      messages: [],
      messageIndex: new Map(),
      tombstones: new Set(),
      receipts: new Map(),
      tabs: new Map(),
      joinRequests: new Map(),
      idleTimer: undefined,
      hostTransferTimer: undefined,
      hostVacant: false,
      restoreUntil: undefined,
      importUntil: undefined,
    }
  }

  private secretFor(room: Room): string {
    return hostSecretFor(this.opts.hostSecretKey, room.code, room.hostMemberId, room.hostEpoch)
  }

  private isBlocked(
    room: Room,
    memberId: string,
    ip: string,
    existing: Member | undefined,
  ): boolean {
    // An IP block only stops newcomers: members already in the room from that network stay.
    return (
      room.blocked.memberIds.has(memberId) || (existing === undefined && room.blocked.ips.has(ip))
    )
  }

  private addMember(room: Room, memberId: string, conn: Connection): Member {
    const now = this.now()
    const member: Member = {
      memberId,
      name: conn.name ?? 'Anonymous',
      deviceLabel: conn.deviceLabel,
      ip: conn.ip,
      publicId: conn.publicId,
      joinedAt: now,
      lastSeen: now,
      connections: new Set(),
    }
    room.members.set(memberId, member)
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
    // A member rebuilt from a restore snapshot learns their public id when they come back.
    member.publicId = conn.publicId ?? member.publicId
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
    } else if (
      room.hostVacant ||
      // A restored room that never learned who its host was, once restoring is over.
      (room.hostMemberId === NO_HOST && !this.isRestoring(room))
    ) {
      tookOver = room.members.get(room.hostMemberId)
      this.assignHost(room, member)
      hostSecret = this.secretFor(room)
    }

    conn.send({
      type: 'room:joined',
      state: toRoomView(room, member),
      sessionToken: this.tokenFor(room, member.memberId, opts.sessionToken),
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
    const ctx = this.contextOf(conn)
    conn.roomCode = undefined
    if (!ctx) return
    const { room, member } = ctx
    if (!member.connections.delete(conn)) return
    for (const fn of this.events.connectionRemoved) fn(room, member, conn)

    if (isOnline(member)) return // other tabs of the same device are still here

    member.lastSeen = this.now()
    for (const fn of this.events.memberOffline) fn(room, member)
    const wasHost = isHost(room, member)
    this.dropMember(room, member)
    // An explicit leave hands the host role over at once; there's nothing to wait for.
    if (wasHost) this.handOver(room, member, 'left')
    this.scheduleIdleIfEmpty(room)
  }

  /** Disconnects a member, tells them they were removed, and drops them from the room. */
  private expel(room: Room, member: Member): void {
    const conns = [...member.connections]
    member.connections.clear()
    for (const c of conns) {
      c.roomCode = undefined
      c.send({ type: 'removed', code: room.code })
    }
    for (const c of conns) for (const fn of this.events.connectionRemoved) fn(room, member, c)
    this.dropMember(room, member)
  }

  /** Deletes a member and their sessions, and tells everyone. */
  private dropMember(room: Room, member: Member): void {
    room.members.delete(member.memberId)
    for (const [token, memberId] of room.sessions) {
      if (memberId === member.memberId) room.sessions.delete(token)
    }
    this.broadcast(room, () => ({ type: 'member:left', memberId: member.memberId }))
    for (const fn of this.events.memberRemoved) fn(room, member)
  }

  private requestToJoin(room: Room, conn: Connection, memberId: string): Result {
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
      memberId,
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
    if (room.blocked.memberIds.has(req.memberId) || room.blocked.ips.has(req.ip)) {
      this.resolveRequest(room, req, 'denied')
      return ok
    }
    const existing = room.members.get(req.memberId)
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
    const member = existing ?? this.addMember(room, req.memberId, req.conn)
    this.attach(room, member, req.conn, { isNew: existing === undefined })
    // Other tabs of the same device waiting on this room are members now too.
    for (const other of [...room.joinRequests.values()]) {
      if (other.memberId !== req.memberId) continue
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

  /**
   * Hands the host role over if the host stays offline. A restored room waits until its restore
   * window closes, since the host may still come back with their snapshot.
   */
  private scheduleHostTransfer(room: Room): void {
    if (room.hostTransferTimer) return
    const restoreLeft = room.restoreUntil !== undefined ? room.restoreUntil - this.now() : 0
    room.hostTransferTimer = setTimeout(
      () => {
        room.hostTransferTimer = undefined
        const host = room.members.get(room.hostMemberId)
        if (host && isOnline(host)) return
        this.handOver(room, host, host ? 'timeout' : 'vacant')
      },
      Math.max(this.hostTransferDelayMs, restoreLeft),
    )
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

  /** Makes `host` the host with a new epoch (older host secrets stop counting). */
  private assignHost(room: Room, host: Member): void {
    clearHostTimer(room)
    room.hostVacant = false
    room.hostMemberId = host.memberId
    room.hostEpoch = Math.max(0, room.hostEpoch + 1)
  }

  private setHost(
    room: Room,
    host: Member,
    previous: Member | undefined,
    reason: HostChangeReason,
  ): void {
    this.assignHost(room, host)
    this.announceHost(room, host, previous, reason, undefined, this.secretFor(room))
  }

  /**
   * Tells everyone who the host is now. Each viewer gets their own copy: only the new host's has
   * IPs, the join requests, the blocklist and the new secret.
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
        // A new host who arrives via `attach` gets the secret in `room:joined` instead.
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
    const host = room.members.get(room.hostMemberId)
    if (host) for (const c of host.connections) c.send(msg)
  }

  private tokenFor(room: Room, memberId: string, presented: string | undefined): string {
    if (presented !== undefined && room.sessions.get(presented) === memberId) return presented
    const token = randomToken()
    room.sessions.set(token, memberId)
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

function clearHostTimer(room: Room): void {
  if (room.hostTransferTimer) clearTimeout(room.hostTransferTimer)
  room.hostTransferTimer = undefined
}

function helloRequired(): Result {
  return { ok: false, code: 'hello_required', message: 'Send hello first.' }
}

function maxRooms(): Result {
  return {
    ok: false,
    code: 'max_rooms',
    message: 'The server is at capacity right now. Please try again in a few minutes.',
  }
}

function blocked(): Result {
  return { ok: false, code: 'blocked', message: 'You were removed from this room.' }
}

function requestGone(): Result {
  return { ok: false, code: 'not_found', message: 'That request is no longer pending.' }
}

function memberGone(): Result {
  return { ok: false, code: 'not_found', message: 'That person is no longer in the room.' }
}
