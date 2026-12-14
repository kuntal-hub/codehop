import { randomBytes } from 'node:crypto'
import type { InviteStatus, ServerMessage } from '@codeshare/shared'
import type { Logger } from './log'
import type { PresenceService } from './presence'
import type { Result, RoomManager } from './rooms/RoomManager'
import { isOnline, type Connection, type Room } from './rooms/types'
import { isHost } from './rooms/views'

/** A host's open invitation to one of their people. */
interface Invite {
  readonly inviteId: string
  readonly roomCode: string
  /** The inviting host (status updates go to them while they are in the room). */
  readonly fromMemberId: string
  /** The invited person's public id. */
  readonly to: string
  readonly expiresAt: number
  timer: NodeJS.Timeout | undefined
}

export interface InviteOptions {
  ttlMs: number
  now?: () => number
}

const gone: Result = {
  ok: false,
  code: 'not_found',
  message: 'This invitation is no longer valid.',
}

/**
 * Host invitations (step 3 of "your people"), in memory only. A host may invite someone only if
 * they see each other (see PresenceService.canReach). Accepting joins the room without the
 * host's approval; the room's blocklist and participant limit still apply.
 */
export class InviteService {
  private readonly invites = new Map<string, Invite>()
  private readonly now: () => number

  constructor(
    private readonly rooms: RoomManager,
    private readonly presence: PresenceService,
    private readonly logger: Logger,
    private readonly opts: InviteOptions,
  ) {
    this.now = opts.now ?? Date.now
    rooms.events.roomDestroyed.add((room) => {
      for (const inv of [...this.invites.values()]) {
        if (inv.roomCode === room.code) this.close(inv, undefined)
      }
    })
  }

  /** Open invitations (for tests). */
  get size(): number {
    return this.invites.size
  }

  send(conn: Connection, to: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return { ok: false, code: 'not_in_room', message: 'Join a room first.' }
    const { room, member: host } = ctx
    if (!isHost(room, host)) {
      return { ok: false, code: 'forbidden', message: 'Only the host can invite people.' }
    }
    const from = conn.publicId
    if (from === undefined || to === from || !this.presence.canReach(conn, to)) {
      return { ok: false, code: 'not_found', message: 'They’re not online right now.' }
    }
    for (const m of room.members.values()) {
      if (m.publicId === to && isOnline(m)) {
        return { ok: false, code: 'forbidden', message: `${m.name} is already in this room.` }
      }
    }

    // A new invitation to the same person replaces the old one.
    for (const old of [...this.invites.values()]) {
      if (old.roomCode === room.code && old.to === to) this.close(old, undefined)
    }

    const inv: Invite = {
      inviteId: randomBytes(12).toString('base64url'),
      roomCode: room.code,
      fromMemberId: host.memberId,
      to,
      expiresAt: this.now() + this.opts.ttlMs,
      timer: undefined,
    }
    inv.timer = setTimeout(() => {
      inv.timer = undefined
      if (this.invites.get(inv.inviteId) === inv) this.close(inv, 'expired')
    }, this.opts.ttlMs)
    inv.timer.unref()
    this.invites.set(inv.inviteId, inv)

    const received: ServerMessage = {
      type: 'invite:received',
      inviteId: inv.inviteId,
      fromName: host.name,
      fromPublicId: from,
      expiresAt: inv.expiresAt,
    }
    for (const c of this.presence.connectionsVisibleTo(to, from)) c.send(received)
    this.notifyHost(room, inv, 'pending')
    this.logger.event('invite.sent', { open: this.invites.size })
    return { ok: true }
  }

  accept(conn: Connection, inviteId: string): Result {
    const inv = this.invites.get(inviteId)
    if (!inv || inv.to !== conn.publicId) return gone
    if (!this.rooms.getRoom(inv.roomCode)) {
      this.close(inv, undefined)
      return gone
    }
    const result = this.rooms.join(conn, inv.roomCode, undefined, true)
    // A full room may have space later: the invitation stays open until it expires.
    if (result.ok) this.close(inv, 'accepted', conn)
    return result
  }

  decline(conn: Connection, inviteId: string): Result {
    const inv = this.invites.get(inviteId)
    if (!inv || inv.to !== conn.publicId) return gone
    this.close(inv, 'declined')
    return { ok: true }
  }

  /** Forgets every invitation (server shutdown, tests, and the test-only restart). */
  dispose(): void {
    for (const inv of this.invites.values()) if (inv.timer) clearTimeout(inv.timer)
    this.invites.clear()
  }

  /**
   * Ends an invitation: the invited person's tabs drop it (except `except`, which answered), and
   * the host learns the outcome (if there is one to tell).
   */
  private close(inv: Invite, outcome: InviteStatus | undefined, except?: Connection): void {
    if (inv.timer) clearTimeout(inv.timer)
    inv.timer = undefined
    this.invites.delete(inv.inviteId)
    const cancelled: ServerMessage = { type: 'invite:cancelled', inviteId: inv.inviteId }
    for (const c of this.presence.connectionsOf(inv.to)) if (c !== except) c.send(cancelled)
    const room = this.rooms.getRoom(inv.roomCode)
    if (room && outcome !== undefined) this.notifyHost(room, inv, outcome)
  }

  private notifyHost(room: Room, inv: Invite, status: InviteStatus): void {
    const host = room.members.get(inv.fromMemberId)
    if (!host) return
    const msg: ServerMessage = {
      type: 'invite:status',
      to: inv.to,
      status,
      ...(status === 'pending' ? { expiresAt: inv.expiresAt } : {}),
    }
    for (const c of host.connections) c.send(msg)
  }
}
