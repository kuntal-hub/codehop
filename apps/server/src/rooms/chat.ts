import { LIMITS } from '@codeshare/shared'
import { ulid } from '../crypto'
import type { Logger } from '../log'
import type { HostChangeReason, Result, RoomManager } from './RoomManager'
import type { Connection, Member, Room, StoredMessage } from './types'
import { isHost, toChatView } from './views'

function hostChangeText(
  host: string,
  previous: string | undefined,
  reason: HostChangeReason,
): string {
  const was = previous ?? 'The host'
  switch (reason) {
    case 'transfer':
      return `${was} made ${host} the host.`
    case 'left':
      return `${was} left. ${host} is now the host.`
    case 'timeout':
      return `${was} has been away for a minute. ${host} is now the host.`
    case 'vacant':
      return `${host} is now the host.`
  }
}

/** Deleted ids kept beyond the message window, so restores (phase 5) can't resurrect them. */
const MAX_TOMBSTONES = 1000

const notInRoom: Result = { ok: false, code: 'not_in_room', message: 'Join a room first.' }
const ok: Result = { ok: true }

/**
 * Chat on top of the room layer. Messages are kept in memory only and never logged.
 *
 * Sends are idempotent by message id: a client re-sending an unacknowledged message (outbox after
 * a reconnect) gets the stored copy back instead of creating a duplicate.
 */
export class ChatService {
  constructor(
    private readonly rooms: RoomManager,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {
    rooms.events.hostChanged.add((room, host, previous, reason) => {
      this.announce(room, host, hostChangeText(host.name, previous?.name, reason))
    })
  }

  /** Posts a server announcement about `subject` (e.g. "Ben is now the host."). */
  private announce(room: Room, subject: Member, text: string): void {
    const message: StoredMessage = {
      id: ulid(this.now()),
      authorClientId: '',
      authorId: subject.memberId,
      authorName: subject.name,
      text,
      createdAt: this.now(),
      editedAt: undefined,
      version: 1,
      deleted: false,
      system: true,
    }
    room.messages.push(message)
    room.messageIndex.set(message.id, message)
    trimHistory(room)
    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
  }

  send(conn: Connection, id: string, text: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx

    if (room.tombstones.has(id)) {
      conn.send({ type: 'chat:deleted', id })
      return ok
    }
    const existing = room.messageIndex.get(id)
    if (existing) {
      if (existing.authorClientId !== member.clientId) {
        return { ok: false, code: 'forbidden', message: 'Message id already in use.' }
      }
      conn.send({ type: 'chat:message', message: toChatView(existing) })
      return ok
    }

    const message: StoredMessage = {
      id,
      authorClientId: member.clientId,
      authorId: member.memberId,
      authorName: member.name,
      text,
      createdAt: this.now(),
      editedAt: undefined,
      version: 1,
      deleted: false,
      system: false,
    }
    room.messages.push(message)
    room.messageIndex.set(id, message)
    trimHistory(room)

    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
    this.logger.event('chat.sent', { count: room.messages.length })
    return ok
  }

  edit(conn: Connection, id: string, text: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    const message = room.messageIndex.get(id)
    if (!message || message.deleted) {
      return { ok: false, code: 'not_found', message: 'That message no longer exists.' }
    }
    if (message.authorClientId !== member.clientId) {
      return { ok: false, code: 'forbidden', message: 'You can only edit your own messages.' }
    }
    message.text = text
    message.editedAt = this.now()
    message.version++
    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:edited', message: view }))
    return ok
  }

  delete(conn: Connection, id: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    if (room.tombstones.has(id)) {
      conn.send({ type: 'chat:deleted', id })
      return ok
    }
    const message = room.messageIndex.get(id)
    if (!message) {
      return { ok: false, code: 'not_found', message: 'That message no longer exists.' }
    }
    if (message.authorClientId !== member.clientId && !isHost(room, member)) {
      return { ok: false, code: 'forbidden', message: 'You can only delete your own messages.' }
    }
    message.text = ''
    message.deleted = true
    message.version++
    room.tombstones.add(id)
    trimTombstones(room)
    this.rooms.broadcast(room, () => ({ type: 'chat:deleted', id }))
    return ok
  }

  /** Relays "typing…" to everyone except the typist's own connections. */
  typing(conn: Connection): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    this.rooms.broadcast(room, (viewer) =>
      viewer === member ? null : { type: 'chat:typing', memberId: member.memberId },
    )
    return ok
  }
}

function trimHistory(room: Room): void {
  while (room.messages.length > LIMITS.maxMessages) {
    const dropped = room.messages.shift()
    if (dropped) room.messageIndex.delete(dropped.id)
  }
}

function trimTombstones(room: Room): void {
  for (const id of room.tombstones) {
    if (room.tombstones.size <= MAX_TOMBSTONES) break
    room.tombstones.delete(id)
  }
}
