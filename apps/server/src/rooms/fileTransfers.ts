import { randomBytes } from 'node:crypto'
import { FILE_LIMITS, type FileSignal } from '@codehop/shared'
import type { Logger } from '../log'
import type { ChatService } from './chat'
import type { Result, RoomManager } from './RoomManager'
import type { Connection, Room } from './types'

type CancelReason = 'cancelled' | 'failed' | 'busy' | 'gone'
type Side = 'holder' | 'requester'

interface Transfer {
  readonly id: string
  readonly messageId: string
  readonly room: Room
  /** The one connection that has the file's bytes. */
  readonly holder: Connection
  readonly requester: Connection
  /** The file's declared size, which the relay holds both sides to. */
  readonly size: number
  lastActivity: number
  /** An answer was forwarded: setup is over, so being quiet no longer means it is stuck. */
  answered: boolean
  relaying: boolean
  /** When this transfer's relay tickets were issued (they are not re-issued while valid). */
  ticketsIssuedAt: number | undefined
  tickets: string[]
}

interface Ticket {
  readonly transferId: string
  readonly side: Side
  readonly expiresAt: number
}

/** How often transfers and tickets that ran out of time are looked for. */
const SWEEP_INTERVAL_MS = 10_000

const forbidden: Result = { ok: false, code: 'forbidden', message: 'That is not your transfer.' }
const unknownTransfer: Result = {
  ok: false,
  code: 'not_found',
  message: 'That transfer no longer exists.',
}
const ok: Result = { ok: true }

/**
 * Routes the setup of file transfers between the two connections involved: the one holding the
 * file and the one downloading it. Files themselves never pass through here; this only carries
 * signaling frames, and hands out the tickets for the encrypted relay.
 *
 * Transfers live in memory, are keyed by a client-chosen transfer id, and end as soon as either
 * side finishes or leaves, the file stops being available, or setup (up to the answer) goes quiet.
 */
export class FileTransferService {
  private readonly transfers = new Map<string, Transfer>()
  private readonly tickets = new Map<string, Ticket>()
  private readonly sweepTimer: NodeJS.Timeout

  readonly events = {
    /** A transfer is over (finished, cancelled, dropped or its side left): its relay must stop. */
    transferEnded: new Set<(transferId: string) => void>(),
  }

  constructor(
    private readonly rooms: RoomManager,
    private readonly chat: ChatService,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {
    // A room being destroyed is already unregistered: only the `room` argument is reliable here.
    rooms.events.connectionRemoved.add((_room, _member, conn) => {
      for (const t of [...this.transfers.values()]) {
        if (t.holder === conn || t.requester === conn) this.end(t, 'gone', conn)
      }
    })
    chat.events.fileUnavailable.add((room, messageId) => {
      for (const t of [...this.transfers.values()]) {
        if (t.room === room && t.messageId === messageId) this.end(t, 'gone')
      }
    })
    this.sweepTimer = setInterval(() => {
      this.sweep()
    }, SWEEP_INTERVAL_MS)
    this.sweepTimer.unref()
  }

  /** `conn` asks for the file of message `messageId`; its holder is asked to start sending. */
  request(conn: Connection, messageId: string, transferId: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return { ok: false, code: 'not_in_room', message: 'Join a room first.' }
    const { room } = ctx

    const holder = this.chat.isAvailable(room, messageId)
    const size = room.messageIndex.get(messageId)?.file?.size
    if (!holder || size === undefined) {
      return { ok: false, code: 'not_found', message: 'That file is no longer available.' }
    }
    if (this.transfers.has(transferId) || holder === conn) return forbidden

    let active = 0
    for (const t of this.transfers.values()) if (t.requester === conn) active++
    if (active >= FILE_LIMITS.maxDownloadsPerRequester) {
      return { ok: false, code: 'limit_reached', message: 'Too many downloads at once.' }
    }

    this.transfers.set(transferId, {
      id: transferId,
      messageId,
      room,
      holder,
      requester: conn,
      size,
      lastActivity: this.now(),
      answered: false,
      relaying: false,
      ticketsIssuedAt: undefined,
      tickets: [],
    })
    holder.send({ type: 'file:request', messageId, transferId })
    this.logger.event('file.requested', { transfers: this.transfers.size })
    return ok
  }

  /** Forwards a signaling frame to the other side of the transfer. */
  signal(conn: Connection, transferId: string, signal: FileSignal): Result {
    const found = this.participant(conn, transferId)
    if (!found.ok) return found.result
    found.transfer.lastActivity = this.now()
    // A direct download sends no more signaling once its data channel is open, and may take
    // longer than the setup timeout: from here the transfer ends only by done, cancel or leaving.
    if (signal.kind === 'answer') found.transfer.answered = true
    found.other.send({ type: 'file:signal', transferId, signal })
    return ok
  }

  /** Ends the transfer, telling the other side why. */
  cancel(conn: Connection, transferId: string, reason: 'cancelled' | 'failed' | 'busy'): Result {
    const found = this.participant(conn, transferId)
    if (!found.ok) return found.result
    this.end(found.transfer, reason, conn)
    return ok
  }

  /** The download finished: tells the other side and ends the transfer. */
  done(conn: Connection, transferId: string): Result {
    const found = this.participant(conn, transferId)
    if (!found.ok) return found.result
    this.forget(found.transfer)
    found.other.send({ type: 'file:done', transferId })
    return ok
  }

  /**
   * Either side wants the relay: both are given their own one-use ticket for it. Asking again
   * while the tickets are still valid changes nothing, so both sides can ask at once. Once the
   * relay is running, no more tickets are given for this transfer.
   */
  relay(conn: Connection, transferId: string): Result {
    const found = this.participant(conn, transferId)
    if (!found.ok) return found.result
    const { transfer: t } = found
    const now = this.now()
    t.lastActivity = now
    if (t.ticketsIssuedAt !== undefined && now - t.ticketsIssuedAt < FILE_LIMITS.relayTicketTtlMs) {
      return ok
    }
    if (t.relaying) {
      return { ok: false, code: 'forbidden', message: 'That transfer is already on the relay.' }
    }
    this.dropTickets(t)
    t.ticketsIssuedAt = now
    for (const [side, to] of [
      ['holder', t.holder],
      ['requester', t.requester],
    ] as const) {
      const ticket = randomBytes(24).toString('base64url')
      this.tickets.set(ticket, {
        transferId: t.id,
        side,
        expiresAt: now + FILE_LIMITS.relayTicketTtlMs,
      })
      t.tickets.push(ticket)
      to.send({ type: 'file:relay-ticket', transferId: t.id, ticket })
    }
    return ok
  }

  /**
   * Spends a relay ticket (once): says which transfer and side it is for, how big the file is
   * declared to be, and the ip that side connected from. Undefined if the ticket is unknown,
   * used, expired, or its transfer is over.
   */
  takeTicket(
    ticket: string,
  ): { transferId: string; side: Side; size: number; ip: string } | undefined {
    const entry = this.tickets.get(ticket)
    if (!entry) return undefined
    this.tickets.delete(ticket)
    const t = this.transfers.get(entry.transferId)
    if (!t || entry.expiresAt <= this.now()) return undefined
    return {
      transferId: t.id,
      side: entry.side,
      size: t.size,
      ip: (entry.side === 'holder' ? t.holder : t.requester).ip,
    }
  }

  /** The relay for this transfer is running: it is not dropped for being quiet. */
  relayStarted(transferId: string): void {
    const t = this.transfers.get(transferId)
    if (t) t.relaying = true
  }

  /** The relay for this transfer has stopped; the sides are expected to finish or cancel. */
  relayEnded(transferId: string): void {
    const t = this.transfers.get(transferId)
    if (!t) return
    t.relaying = false
    t.lastActivity = this.now()
  }

  /** Forgets every transfer and ticket without telling anyone (their connections are gone). */
  reset(): void {
    for (const t of [...this.transfers.values()]) this.forget(t)
    this.tickets.clear()
  }

  dispose(): void {
    clearInterval(this.sweepTimer)
    this.transfers.clear()
    this.tickets.clear()
  }

  private participant(
    conn: Connection,
    transferId: string,
  ): { ok: true; transfer: Transfer; other: Connection } | { ok: false; result: Result } {
    const transfer = this.transfers.get(transferId)
    if (!transfer) return { ok: false, result: unknownTransfer }
    if (conn === transfer.holder) return { ok: true, transfer, other: transfer.requester }
    if (conn === transfer.requester) return { ok: true, transfer, other: transfer.holder }
    return { ok: false, result: forbidden }
  }

  /** Ends a transfer and tells both sides, except `except` (who caused it and already knows). */
  private end(t: Transfer, reason: CancelReason, except?: Connection): void {
    this.forget(t)
    for (const side of [t.holder, t.requester]) {
      if (side !== except) side.send({ type: 'file:cancel', transferId: t.id, reason })
    }
  }

  private forget(t: Transfer): void {
    this.transfers.delete(t.id)
    this.dropTickets(t)
    for (const fn of this.events.transferEnded) fn(t.id)
  }

  private dropTickets(t: Transfer): void {
    for (const ticket of t.tickets) this.tickets.delete(ticket)
    t.tickets = []
  }

  private sweep(): void {
    const now = this.now()
    for (const t of [...this.transfers.values()]) {
      if (!t.relaying && !t.answered && now - t.lastActivity >= FILE_LIMITS.setupTimeoutMs) {
        this.end(t, 'failed')
        this.logger.event('file.timed_out', { transfers: this.transfers.size })
      }
    }
    for (const [ticket, entry] of this.tickets) {
      if (entry.expiresAt <= now) this.tickets.delete(ticket)
    }
  }
}
