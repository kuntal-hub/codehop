import {
  LIMITS,
  MAX_KNOWN_MEMBERS,
  MAX_TOMBSTONES,
  utf8ByteLength,
  type ChatFile,
  type ChatMessage,
  type ImportedMessage,
} from '@codehop/shared'
import { SERVER_FULL_MESSAGE, type ContentBudget } from '../budget'
import { deriveMemberId, ulid } from '../crypto'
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
    case 'restored':
      return `${host} is back as the host.`
  }
}

const notInRoom: Result = { ok: false, code: 'not_in_room', message: 'Join a room first.' }
const serverFull: Result = { ok: false, code: 'server_full', message: SERVER_FULL_MESSAGE }
const ok: Result = { ok: true }

/** What a file message's metadata costs in memory (the bytes themselves never reach the server). */
const fileBytes = (f: ChatFile): number =>
  utf8ByteLength(f.name) + utf8ByteLength(f.type) + f.sha256.length + (f.voice?.peaks.length ?? 0)

const sizeOf = (m: StoredMessage): number =>
  m.deleted ? 0 : utf8ByteLength(m.text) + (m.file ? fileBytes(m.file) : 0)

/**
 * Chat on top of the room layer. Messages are kept in memory only and never logged.
 *
 * Sends are idempotent by message id: a client re-sending an unacknowledged message (outbox after
 * a reconnect) gets the stored copy back instead of creating a duplicate.
 *
 * A file message remembers its holder: the one connection whose page has the file's bytes. The
 * file counts as available while that connection is in the room.
 */
export class ChatService {
  readonly events = {
    /** A file message stopped being available (holder left, or the message was deleted). */
    fileUnavailable: new Set<(room: Room, messageId: string) => void>(),
  }

  constructor(
    private readonly rooms: RoomManager,
    private readonly budget: ContentBudget,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {
    rooms.events.hostChanged.add((room, host, previous, reason) => {
      this.announce(room, host, hostChangeText(host.name, previous?.name, reason))
    })
    rooms.events.roomDestroyed.add((room) => {
      let bytes = 0
      for (const m of room.messages) bytes += sizeOf(m)
      this.budget.add(-bytes)
    })
    rooms.events.connectionRemoved.add((room, _member, conn) => {
      // A room being destroyed is already unregistered: nobody is left to tell.
      const live = rooms.getRoom(room.code) === room
      for (const m of room.messages) {
        if (m.holder !== conn) continue
        this.release(room, m, live)
      }
    })
  }

  /** The connection holding the file of message `messageId`, if it is available. */
  isAvailable(room: Room, messageId: string): Connection | undefined {
    const message = room.messageIndex.get(messageId)
    return message?.deleted ? undefined : message?.holder
  }

  /** Posts a server announcement about `subject` (e.g. "Ben is now the host."). */
  private announce(room: Room, subject: Member, text: string): void {
    const message: StoredMessage = {
      id: ulid(this.now()),
      authorId: subject.memberId,
      authorName: subject.name,
      text,
      createdAt: this.now(),
      editedAt: undefined,
      version: 1,
      deleted: false,
      system: true,
      replyTo: undefined,
    }
    this.store(room, message)
    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
  }

  send(conn: Connection, id: string, text: string, replyTo?: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx

    if (room.tombstones.has(id)) {
      conn.send({ type: 'chat:deleted', id })
      return ok
    }
    const existing = room.messageIndex.get(id)
    if (existing) {
      if (existing.authorId !== member.memberId || existing.system) {
        return { ok: false, code: 'forbidden', message: 'Message id already in use.' }
      }
      conn.send({ type: 'chat:message', message: toChatView(existing) })
      return ok
    }
    if (!this.budget.fits(utf8ByteLength(text))) return serverFull

    const message: StoredMessage = {
      id,
      authorId: member.memberId,
      authorName: member.name,
      text,
      createdAt: this.now(),
      editedAt: undefined,
      version: 1,
      deleted: false,
      system: false,
      replyTo: replyLink(room, replyTo),
    }
    this.store(room, message)

    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
    this.logger.event('chat.sent', { count: room.messages.length })
    return ok
  }

  /**
   * Shares a file: a message with the file's metadata, held by the sender's connection. Idempotent
   * by id like `send`.
   */
  sendFile(conn: Connection, id: string, file: ChatFile, replyTo?: string): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx

    if (room.tombstones.has(id)) {
      conn.send({ type: 'chat:deleted', id })
      return ok
    }
    const existing = room.messageIndex.get(id)
    if (existing) {
      if (
        existing.authorId !== member.memberId ||
        existing.system ||
        (existing.file === undefined && !existing.deleted)
      ) {
        return { ok: false, code: 'forbidden', message: 'Message id already in use.' }
      }
      conn.send({ type: 'chat:message', message: toChatView(existing) })
      return ok
    }
    if (!this.budget.fits(fileBytes(file))) return serverFull

    const message: StoredMessage = {
      id,
      authorId: member.memberId,
      authorName: member.name,
      text: '',
      createdAt: this.now(),
      editedAt: undefined,
      version: 1,
      deleted: false,
      system: false,
      replyTo: replyLink(room, replyTo),
      file: { ...file },
      holder: conn,
    }
    this.store(room, message)

    const view = toChatView(message)
    this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
    this.logger.event('chat.file_shared', { count: room.messages.length })
    return ok
  }

  /**
   * After a reconnect: makes this connection the holder of the member's own files it still has.
   * Other people's files, text messages and deleted messages are ignored.
   */
  claim(conn: Connection, ids: string[]): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    for (const id of new Set(ids)) {
      const message = room.messageIndex.get(id)
      if (!message?.file || message.deleted || message.authorId !== member.memberId) continue
      const wasAvailable = message.holder !== undefined
      message.holder = conn
      if (!wasAvailable) this.broadcastStatus(room, message)
    }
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
    if (message.authorId !== member.memberId || message.system) {
      return { ok: false, code: 'forbidden', message: 'You can only edit your own messages.' }
    }
    if (message.file) {
      return { ok: false, code: 'forbidden', message: "A shared file can't be edited." }
    }
    const delta = utf8ByteLength(text) - sizeOf(message)
    if (!this.budget.fits(delta)) return serverFull
    this.budget.add(delta)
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
    const isAuthor = message.authorId === member.memberId && !message.system
    if (!isAuthor && !isHost(room, member)) {
      return { ok: false, code: 'forbidden', message: 'You can only delete your own messages.' }
    }
    this.markDeleted(room, message)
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

  /**
   * Records how far a member has got and tells the others. Values only go up (another tab of
   * theirs may be further), and never past now: nobody has read what isn't written yet.
   */
  receipt(conn: Connection, delivered: number, read: number): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    const { memberId } = member
    const now = this.now()
    const before = room.receipts.get(memberId) ?? { delivered: 0, read: 0 }
    const nextRead = Math.max(before.read, Math.min(read, now))
    const next = {
      read: nextRead,
      delivered: Math.max(before.delivered, Math.min(delivered, now), nextRead),
    }
    if (next.read === before.read && next.delivered === before.delivered) return ok
    // Set again so the map's order is "last heard from", and the oldest are dropped first.
    room.receipts.delete(memberId)
    room.receipts.set(memberId, next)
    for (const id of room.receipts.keys()) {
      if (room.receipts.size <= MAX_KNOWN_MEMBERS) break
      room.receipts.delete(id)
    }
    this.rooms.broadcast(room, (viewer) =>
      viewer === member ? null : { type: 'chat:receipt', receipt: { memberId, ...next } },
    )
    return ok
  }

  /**
   * Merges one batch of a restoring client's chat history (§9): union by id, the higher version
   * wins, and a deletion always wins. Everyone else is sent what was new to them.
   */
  restoreBatch(
    conn: Connection,
    code: string,
    messages: ChatMessage[],
    tombstones: string[],
  ): Result {
    const ctx = this.rooms.contextOf(conn)
    if (ctx?.room.code !== code) return notInRoom
    const { room } = ctx
    if (!this.rooms.isRestoring(room)) {
      return { ok: false, code: 'forbidden', message: 'This room is no longer being restored.' }
    }

    const added: StoredMessage[] = []
    const edited: StoredMessage[] = []
    const deleted: string[] = []
    const dead = new Set([...tombstones, ...messages.filter((m) => m.deleted).map((m) => m.id)])

    for (const incoming of messages) {
      const existing = room.messageIndex.get(incoming.id)
      if (!existing) {
        const message: StoredMessage = {
          id: incoming.id,
          authorId: incoming.authorId,
          authorName: incoming.authorName,
          text: dead.has(incoming.id) ? '' : incoming.text,
          createdAt: incoming.createdAt,
          editedAt: incoming.editedAt,
          version: incoming.version,
          deleted: dead.has(incoming.id) || room.tombstones.has(incoming.id),
          system: incoming.system === true,
          replyTo: incoming.replyTo,
        }
        // A file message keeps its metadata but has no holder until its owner claims it, and
        // whatever text or availability the client sent with it is not trusted.
        if (incoming.file && !message.system && !message.deleted) {
          message.file = { ...incoming.file }
          message.text = ''
        }
        if (message.deleted) message.text = ''
        room.messages.push(message)
        room.messageIndex.set(message.id, message)
        this.budget.add(sizeOf(message))
        added.push(message)
      } else if (
        !existing.deleted &&
        !existing.file &&
        !dead.has(incoming.id) &&
        incoming.version > existing.version
      ) {
        this.budget.add(utf8ByteLength(incoming.text) - sizeOf(existing))
        existing.text = incoming.text
        existing.editedAt = incoming.editedAt
        existing.version = incoming.version
        edited.push(existing)
      }
    }
    for (const id of dead) {
      const message = room.messageIndex.get(id)
      if (message && !message.deleted && !added.includes(message)) {
        this.markDeleted(room, message)
        deleted.push(id)
      } else {
        room.tombstones.add(id)
      }
    }
    // ULIDs sort by time, so this restores chronological order after inserting older messages.
    room.messages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    this.trimHistory(room)
    trimTombstones(room)

    for (const m of added) {
      if (!room.messageIndex.has(m.id)) continue // trimmed away
      const view = toChatView(m)
      this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }), conn)
    }
    for (const m of edited) {
      const view = toChatView(m)
      this.rooms.broadcast(room, () => ({ type: 'chat:edited', message: view }), conn)
    }
    for (const id of deleted) {
      this.rooms.broadcast(room, () => ({ type: 'chat:deleted', id }), conn)
    }
    this.logger.event('chat.restored', { added: added.length, messages: room.messages.length })
    return ok
  }

  /**
   * Adds chat history from an export to a room just created from it (§10). Host only, and only
   * for a short while after creation. Imported messages belong to placeholder authors, so nobody
   * can edit them; the host can still delete them.
   */
  importBatch(conn: Connection, messages: ImportedMessage[]): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx
    if (!isHost(room, member) || room.importUntil === undefined || this.now() >= room.importUntil) {
      return { ok: false, code: 'forbidden', message: 'Chat history can no longer be imported.' }
    }
    const fresh = messages.filter((m) => !room.messageIndex.has(m.id) && !room.tombstones.has(m.id))
    const bytes = fresh.reduce((n, m) => n + utf8ByteLength(m.text), 0)
    if (!this.budget.fits(bytes)) return serverFull

    const added: StoredMessage[] = []
    for (const m of fresh) {
      const message: StoredMessage = {
        id: m.id,
        // Same name → same placeholder author, so messages still group by person.
        authorId: deriveMemberId(room.code, `import:${m.authorName}`),
        authorName: m.authorName,
        text: m.text,
        createdAt: m.createdAt,
        editedAt: m.editedAt,
        version: m.editedAt !== undefined ? 2 : 1,
        deleted: false,
        system: false,
        replyTo: m.replyTo,
      }
      room.messages.push(message)
      room.messageIndex.set(message.id, message)
      this.budget.add(sizeOf(message))
      added.push(message)
    }
    room.messages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    this.trimHistory(room)
    for (const m of added) {
      if (!room.messageIndex.has(m.id)) continue
      const view = toChatView(m)
      this.rooms.broadcast(room, () => ({ type: 'chat:message', message: view }))
    }
    this.logger.event('chat.imported', { added: added.length, messages: room.messages.length })
    return ok
  }

  private store(room: Room, message: StoredMessage): void {
    room.messages.push(message)
    room.messageIndex.set(message.id, message)
    this.budget.add(sizeOf(message))
    this.trimHistory(room)
  }

  private markDeleted(room: Room, message: StoredMessage): void {
    this.budget.add(-sizeOf(message))
    message.text = ''
    message.deleted = true
    message.version++
    room.tombstones.add(message.id)
    trimTombstones(room)
    // The placeholder no longer says what the file was, and nobody can fetch it any more.
    message.file = undefined
    if (message.holder) {
      message.holder = undefined
      for (const fn of this.events.fileUnavailable) fn(room, message.id)
    }
  }

  /** The holder of `message` is gone: tell everyone (unless the room is) and the listeners. */
  private release(room: Room, message: StoredMessage, announce: boolean): void {
    message.holder = undefined
    if (announce) this.broadcastStatus(room, message)
    for (const fn of this.events.fileUnavailable) fn(room, message.id)
  }

  private broadcastStatus(room: Room, message: StoredMessage): void {
    const available = message.holder !== undefined
    this.rooms.broadcast(room, () => ({ type: 'chat:file-status', id: message.id, available }))
  }

  private trimHistory(room: Room): void {
    while (room.messages.length > LIMITS.maxMessages) {
      const dropped = room.messages.shift()
      if (!dropped) break
      room.messageIndex.delete(dropped.id)
      this.budget.add(-sizeOf(dropped))
      // Nobody can ask for a file that has left the history any more.
      if (dropped.holder) {
        dropped.holder = undefined
        for (const fn of this.events.fileUnavailable) fn(room, dropped.id)
      }
    }
  }
}

/**
 * A reply keeps its link only to a message still in the history (deleted ones included, so the
 * quote can say so). Announcements can't be replied to.
 */
function replyLink(room: Room, replyTo: string | undefined): string | undefined {
  const target = replyTo === undefined ? undefined : room.messageIndex.get(replyTo)
  return target && !target.system ? target.id : undefined
}

function trimTombstones(room: Room): void {
  for (const id of room.tombstones) {
    if (room.tombstones.size <= MAX_TOMBSTONES) break
    room.tombstones.delete(id)
  }
}
