import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ROOM_SETTINGS,
  LIMITS,
  ROOM_CODE_ALPHABET,
  generateRoomCode,
  utf8ByteLength,
  type ChatFile,
  type ChatMessage,
  type RestoreSnapshot,
  type ServerMessage,
} from '@codehop/shared'
import { ContentBudget } from '../src/budget'
import { loadConfig } from '../src/config'
import { deriveMemberId } from '../src/crypto'
import type { Logger } from '../src/log'
import { ChatService } from '../src/rooms/chat'
import { RoomManager } from '../src/rooms/RoomManager'
import type { Connection, Room } from '../src/rooms/types'
import { eventually } from './collabHelpers'
import { startServer, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []
let seq = 0

/** A valid, unique ULID-shaped id. */
function msgId(): string {
  let n = seq++
  let tail = ''
  for (let i = 0; i < 8; i++) {
    tail = ROOM_CODE_ALPHABET.charAt(n % 32) + tail
    n = Math.floor(n / 32)
  }
  return `01JF8ZK3Q4M5N6P7R8${tail}`
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

async function client(name: string, id?: string): Promise<TestClient> {
  if (!server) throw new Error('no server')
  const c = await TestClient.ready(server.wsUrl, name, {}, id)
  clients.push(c)
  return c
}

/** Ana hosts; Ben and Cat are members. */
async function room() {
  server = await startServer()
  const ana = await client('Ana')
  const { state } = await ana.createRoom()
  const ben = await client('Ben')
  await ben.joinRoom(state.code)
  const cat = await client('Cat')
  await cat.joinRoom(state.code)
  return { code: state.code, ana, ben, cat }
}

describe('receipts', () => {
  it('tells the others how far someone has got, and people who join later', async () => {
    const { code, ana, ben, cat } = await room()
    const id = msgId()
    ana.send({ type: 'chat:send', id, text: 'hello' })
    const { message } = await ben.next('chat:message')
    const at = message.createdAt
    const memberId = deriveMemberId(code, ben.clientId)

    ben.send({ type: 'chat:receipt', delivered: at, read: 0 })
    for (const c of [ana, cat]) {
      expect((await c.next('chat:receipt')).receipt).toEqual({ memberId, delivered: at, read: 0 })
    }
    ben.send({ type: 'chat:receipt', delivered: at, read: at })
    expect((await ana.next('chat:receipt')).receipt).toEqual({ memberId, delivered: at, read: at })
    await ben.expectNone('chat:receipt')

    const dan = await client('Dan')
    const { state } = await dan.joinRoom(code)
    expect(state.receipts).toEqual([{ memberId, delivered: at, read: at }])
  })

  it('never goes back, and never past now', async () => {
    const { ana, ben } = await room()
    const before = Date.now()
    ben.send({ type: 'chat:receipt', delivered: 0, read: before * 2 })
    const { receipt } = await ana.next('chat:receipt')
    expect(receipt.read).toBeGreaterThanOrEqual(before)
    expect(receipt.read).toBeLessThanOrEqual(Date.now())
    // What was read was also delivered.
    expect(receipt.delivered).toBe(receipt.read)
    ben.send({ type: 'chat:receipt', delivered: 5, read: 5 })
    await ana.expectNone('chat:receipt')
  })

  it('needs a room', async () => {
    server = await startServer()
    const ana = await client('Ana')
    ana.send({ type: 'chat:receipt', delivered: 1, read: 1 })
    expect((await ana.next('room:error')).requestType).toBe('chat:receipt')
  })
})

describe('chat', () => {
  it('passes on that a file is a voice message', async () => {
    const { ana, ben } = await room()
    const voice = { durationMs: 3200, peaks: '0f8' }
    const file = { name: 'v.m4a', size: 900, type: 'audio/mp4', sha256: 'c'.repeat(64), voice }
    ben.send({ type: 'chat:send-file', id: msgId(), file })
    expect((await ana.next('chat:message')).message.file).toEqual(file)
  })

  it('broadcasts a message to everyone, including the sender as an ack', async () => {
    const { ana, ben, cat } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'hello **world**' })
    for (const c of [ana, ben, cat]) {
      const { message } = await c.next('chat:message')
      expect(message).toMatchObject({ id, authorName: 'Ben', text: 'hello **world**', version: 1 })
      expect(message.deleted).toBeUndefined()
    }
    // The author's private clientId never appears.
    for (const frame of [...ana.raw, ...cat.raw]) expect(frame).not.toContain(ben.clientId)
  })

  it('lets the author edit, bumping version and editedAt', async () => {
    const { ana, ben } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'v1' })
    await ana.next('chat:message')
    ben.send({ type: 'chat:edit', id, text: 'v2' })
    const { message } = await ana.next('chat:edited')
    expect(message.text).toBe('v2')
    expect(message.version).toBe(2)
    expect(message.editedAt).toBeTypeOf('number')
  })

  it('refuses edits from anyone but the author, including the host', async () => {
    const { ana, ben, cat } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'mine' })
    await cat.next('chat:message')
    for (const other of [ana, cat]) {
      other.send({ type: 'chat:edit', id, text: 'hijacked' })
      const err = await other.next('room:error')
      expect(err.code).toBe('forbidden')
      expect(err.requestType).toBe('chat:edit')
    }
    await ben.expectNone('chat:edited')
  })

  it('lets the author delete, leaving a placeholder and a tombstone', async () => {
    const { code, ben, cat } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'oops' })
    await cat.next('chat:message')
    ben.send({ type: 'chat:delete', id })
    expect((await cat.next('chat:deleted')).id).toBe(id)

    const late = await client('Dan')
    const joined = await late.joinRoom(code)
    expect(joined.state.tombstones).toContain(id)
    const placeholder = joined.state.messages.find((m) => m.id === id)
    expect(placeholder).toMatchObject({ deleted: true, text: '' })
  })

  it('lets the host delete any message but not other members', async () => {
    const { ana, ben, cat } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'spam' })
    await ana.next('chat:message')
    cat.send({ type: 'chat:delete', id })
    expect((await cat.next('room:error')).code).toBe('forbidden')
    ana.send({ type: 'chat:delete', id })
    expect((await ben.next('chat:deleted')).id).toBe(id)
  })

  it('cannot edit a deleted message', async () => {
    const { ben } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'x' })
    await ben.next('chat:message')
    ben.send({ type: 'chat:delete', id })
    await ben.next('chat:deleted')
    ben.send({ type: 'chat:edit', id, text: 'y' })
    expect((await ben.next('room:error')).code).toBe('not_found')
  })

  it('deduplicates re-sent messages (outbox after reconnect)', async () => {
    server = await startServer()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const benId = randomUUID()
    const ben = await client('Ben', benId)
    await ben.joinRoom(state.code)
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'once' })
    await ana.next('chat:message')
    await ben.close()

    const ben2 = await client('Ben', benId)
    const joined = await ben2.joinRoom(state.code)
    expect(joined.state.messages.filter((m) => m.id === id)).toHaveLength(1)
    ben2.send({ type: 'chat:send', id, text: 'once' })
    expect((await ben2.next('chat:message')).message.id).toBe(id)
    await ana.expectNone('chat:message')

    // Another member can't reuse someone else's id.
    ana.send({ type: 'chat:send', id, text: 'steal' })
    expect((await ana.next('room:error')).code).toBe('forbidden')
  })

  it('re-sending a deleted message id just confirms the deletion', async () => {
    const { ana, ben } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send', id, text: 'x' })
    await ana.next('chat:message')
    ben.send({ type: 'chat:delete', id })
    await ben.next('chat:deleted')
    await ana.next('chat:deleted')
    ben.send({ type: 'chat:send', id, text: 'x' })
    expect((await ben.next('chat:deleted')).id).toBe(id)
    await ana.expectNone('chat:message')
  })

  it('links a reply to the message it answers, also for late joiners', async () => {
    const { code, ana, ben } = await room()
    const question = msgId()
    ana.send({ type: 'chat:send', id: question, text: 'which port?' })
    await ana.next('chat:message')
    await ben.next('chat:message')
    const answer = msgId()
    ben.send({ type: 'chat:send', id: answer, text: '8787', replyTo: question })
    expect((await ana.next('chat:message')).message).toMatchObject({
      id: answer,
      replyTo: question,
    })

    const late = await client('Dan')
    const joined = await late.joinRoom(code)
    expect(joined.state.messages.find((m) => m.id === answer)?.replyTo).toBe(question)
  })

  it('keeps a reply to a deleted message but drops a link to an unknown one', async () => {
    const { ana, ben } = await room()
    const gone = msgId()
    ana.send({ type: 'chat:send', id: gone, text: 'oops' })
    await ana.next('chat:message')
    await ben.next('chat:message')
    ana.send({ type: 'chat:delete', id: gone })
    await ben.next('chat:deleted')

    const toDeleted = msgId()
    ben.send({ type: 'chat:send', id: toDeleted, text: 'what was that?', replyTo: gone })
    expect((await ana.next('chat:message')).message.replyTo).toBe(gone)

    const toUnknown = msgId()
    ben.send({ type: 'chat:send', id: toUnknown, text: 'hm', replyTo: msgId() })
    const { message } = await ana.next('chat:message')
    expect(message.id).toBe(toUnknown)
    expect(message.replyTo).toBeUndefined()
  })

  it('rejects messages over 100 KB', async () => {
    const { ben } = await room()
    ben.send({ type: 'chat:send', id: msgId(), text: 'a'.repeat(LIMITS.maxMessageBytes + 1) })
    expect((await ben.next('room:error')).code).toBe('invalid_message')
    await ben.expectNone('chat:message')
  })

  it('keeps only the newest 500 messages', async () => {
    server = await startServer({
      rateLimits: {
        ...loadConfig({}).rateLimits,
        socketMessages: { limit: 10_000, windowMs: 10_000 },
      },
    })
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ids: string[] = []
    for (let i = 0; i < LIMITS.maxMessages + 5; i++) {
      const id = msgId()
      ids.push(id)
      ana.send({ type: 'chat:send', id, text: `m${String(i)}` })
    }
    for (let i = 0; i < ids.length; i++) await ana.next('chat:message')
    const late = await client('Late')
    const joined = await late.joinRoom(state.code)
    expect(joined.state.messages).toHaveLength(LIMITS.maxMessages)
    expect(joined.state.messages[0]?.id).toBe(ids[5])
    expect(joined.state.messages.at(-1)?.id).toBe(ids.at(-1))
  })

  it('relays typing to others but not back to the typist', async () => {
    const { ana, ben, cat } = await room()
    const benJoined = await ana.next('member:joined')
    ben.send({ type: 'chat:typing' })
    expect((await ana.next('chat:typing')).memberId).toBe(benJoined.member.memberId)
    await cat.next('chat:typing')
    await ben.expectNone('chat:typing')
  })

  it('requires being in a room', async () => {
    server = await startServer()
    const loner = await client('Loner')
    loner.send({ type: 'chat:send', id: msgId(), text: 'hi' })
    expect((await loner.next('room:error')).code).toBe('not_in_room')
  })
})

const SHA = 'a'.repeat(64)

function fileMeta(name = 'notes.txt', size = 1234): ChatFile {
  return { name, size, type: 'text/plain', sha256: SHA }
}

describe('chat files over the control socket', () => {
  it('sendFile stores the file and broadcasts it as available', async () => {
    const { ana, ben, cat } = await room()
    const id = msgId()
    const file = fileMeta()
    ben.send({ type: 'chat:send-file', id, file })
    for (const c of [ana, ben, cat]) {
      const { message } = await c.next('chat:message')
      expect(message).toMatchObject({
        id,
        authorName: 'Ben',
        text: '',
        version: 1,
        file,
        fileAvailable: true,
      })
    }
  })

  it('the file becomes unavailable when the sharing connection closes, even if the member has another tab', async () => {
    server = await startServer()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const benId = randomUUID()
    const benA = await client('Ben', benId)
    await benA.joinRoom(state.code)
    const benB = await client('Ben', benId)
    await benB.joinRoom(state.code)

    const id = msgId()
    benA.send({ type: 'chat:send-file', id, file: fileMeta() })
    await ana.next('chat:message')
    await benB.next('chat:message')

    await benA.close()
    for (const c of [ana, benB]) {
      expect(await c.next('chat:file-status')).toMatchObject({ id, available: false })
    }

    // Ben is still in the room through his other tab.
    const hello = msgId()
    benB.send({ type: 'chat:send', id: hello, text: 'still here' })
    expect((await ana.next('chat:message')).message).toMatchObject({ id: hello, authorName: 'Ben' })
  })

  it('claim makes a reconnected page the holder again', async () => {
    server = await startServer()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const benId = randomUUID()
    const ben = await client('Ben', benId)
    await ben.joinRoom(state.code)
    const id = msgId()
    ben.send({ type: 'chat:send-file', id, file: fileMeta() })
    await ana.next('chat:message')
    await ben.close()
    expect(await ana.next('chat:file-status')).toMatchObject({ id, available: false })

    const ben2 = await client('Ben', benId)
    const joined = await ben2.joinRoom(state.code)
    expect(joined.state.messages.find((m) => m.id === id)).toMatchObject({ fileAvailable: false })
    ben2.send({ type: 'chat:file-claim', ids: [id] })
    for (const c of [ana, ben2]) {
      expect(await c.next('chat:file-status')).toMatchObject({ id, available: true })
    }
  })

  it('chat:edit on a file message is forbidden', async () => {
    const { ben } = await room()
    const id = msgId()
    ben.send({ type: 'chat:send-file', id, file: fileMeta() })
    await ben.next('chat:message')
    ben.send({ type: 'chat:edit', id, text: 'now text' })
    const err = await ben.next('room:error')
    expect(err).toMatchObject({ code: 'forbidden', requestType: 'chat:edit' })
    await ben.expectNone('chat:edited')
  })

  it('rejects a file message with a bad file', async () => {
    const { ben } = await room()
    ben.send({
      type: 'chat:send-file',
      id: msgId(),
      file: { ...fileMeta(), sha256: 'nope' },
    })
    expect((await ben.next('room:error')).code).toBe('invalid_message')
  })
})

const KEY = 'test-host-secret-key-0123456789abcdef'

describe('restoring file messages', () => {
  it('restored file messages arrive unavailable', async () => {
    server = await startServer({ hostSecretKey: KEY, restoreWindowMs: 90_000 })
    const ana = await client('Ana')
    const code = generateRoomCode()
    const anaId = deriveMemberId(code, ana.clientId)
    const snapshot: RestoreSnapshot = {
      createdAt: 1_700_000_000_000,
      settings: structuredClone(DEFAULT_ROOM_SETTINGS),
      hostMemberId: anaId,
      members: [
        {
          memberId: anaId,
          name: 'Ana',
          deviceLabel: 'Chrome on Windows',
          joinedAt: 1_700_000_000_000,
          lastSeen: 1_700_000_001_000,
        },
      ],
      tabs: [],
    }
    ana.send({ type: 'room:restore', code, snapshot })
    await ana.next('room:joined')

    const id = msgId()
    const file = fileMeta()
    const restored: ChatMessage = {
      id,
      authorId: anaId,
      authorName: 'Ana',
      // Neither the text nor the availability of a restored file message is taken on trust.
      text: 'sneaky text',
      createdAt: 1_700_000_000_000,
      version: 1,
      file,
      fileAvailable: true,
    }
    ana.send({ type: 'room:restore:chat', code, messages: [restored], tombstones: [] })

    const ben = await client('Ben')
    const joined = await ben.joinRoom(code)
    const stored = joined.state.messages.find((m) => m.id === id)
    expect(stored).toMatchObject({ id, text: '', file, fileAvailable: false })
  })

  /** Ana's page restores the room (as after a server restart); Ben joins it. */
  async function restoredRoom() {
    server = await startServer({ hostSecretKey: KEY, restoreWindowMs: 90_000 })
    const ana = await client('Ana')
    const code = generateRoomCode()
    const anaId = deriveMemberId(code, ana.clientId)
    const snapshot: RestoreSnapshot = {
      createdAt: 1_700_000_000_000,
      settings: structuredClone(DEFAULT_ROOM_SETTINGS),
      hostMemberId: anaId,
      members: [
        {
          memberId: anaId,
          name: 'Ana',
          deviceLabel: 'Chrome on Windows',
          joinedAt: 1_700_000_000_000,
          lastSeen: 1_700_000_001_000,
        },
      ],
      tabs: [],
    }
    ana.send({ type: 'room:restore', code, snapshot })
    await ana.next('room:joined')
    const id = msgId()
    const restored: ChatMessage = {
      id,
      authorId: anaId,
      authorName: 'Ana',
      text: '',
      createdAt: 1_700_000_000_000,
      version: 1,
      file: fileMeta(),
    }
    return { ana, code, id, restored }
  }

  it('a claim sent after the restore batch makes the sender the holder again', async () => {
    const { ana, code, id, restored } = await restoredRoom()
    ana.send({ type: 'room:restore:chat', code, messages: [restored], tombstones: [] })
    ana.send({ type: 'chat:file-claim', ids: [id] })

    await eventually(() => {
      expect(server?.app.rooms.getRoom(code)?.messageIndex.get(id)?.holder).toBeDefined()
    })

    const ben = await client('Ben')
    const joined = await ben.joinRoom(code)
    expect(joined.state.messages.find((m) => m.id === id)).toMatchObject({ fileAvailable: true })

    const transferId = msgId()
    ben.send({ type: 'file:request', messageId: id, transferId })
    expect(await ana.next('file:request')).toMatchObject({ messageId: id, transferId })
  })

  it('a claim sent before the restore batch finds nothing to claim', async () => {
    // This is why the page sends its claim after the batches, not before.
    const { ana, code, id, restored } = await restoredRoom()
    ana.send({ type: 'chat:file-claim', ids: [id] })
    ana.send({ type: 'room:restore:chat', code, messages: [restored], tombstones: [] })
    await eventually(() => {
      expect(server?.app.rooms.getRoom(code)?.messageIndex.has(id)).toBe(true)
    })

    const ben = await client('Ben')
    const joined = await ben.joinRoom(code)
    expect(joined.state.messages.find((m) => m.id === id)).toMatchObject({ fileAvailable: false })
  })
})

// ---------------------------------------------------------------------------
// Service level: no sockets, so holders and events can be inspected directly
// ---------------------------------------------------------------------------

type FakeConn = Connection & { sent: ServerMessage[] }

let connSeq = 0
function fakeConn(name: string, clientId: string = randomUUID()): FakeConn {
  const sent: ServerMessage[] = []
  return {
    id: ++connSeq,
    ip: '127.0.0.1',
    deviceLabel: 'Test',
    clientId,
    publicId: undefined,
    name,
    roomCode: undefined,
    pendingRequest: undefined,
    sent,
    send: (msg) => {
      sent.push(msg)
    },
    close: () => undefined,
  }
}

function statuses(conn: FakeConn): { id: string; available: boolean }[] {
  return conn.sent.flatMap((m) =>
    m.type === 'chat:file-status' ? [{ id: m.id, available: m.available }] : [],
  )
}

function service(budgetBytes = 10_000_000) {
  const logger: Logger = { event: () => undefined }
  const rooms = new RoomManager({
    maxRooms: 10,
    roomIdleTtlMs: 60_000,
    hostSecretKey: KEY,
    restoreWindowMs: 0,
    uptimeMs: () => 0,
    logger,
  })
  const budget = new ContentBudget(budgetBytes)
  const chat = new ChatService(rooms, budget, logger)
  const unavailable: string[] = []
  chat.events.fileUnavailable.add((_room, id) => unavailable.push(id))
  const removed: number[] = []
  rooms.events.connectionRemoved.add((_room, _member, conn) => removed.push(conn.id))

  const ana = fakeConn('Ana')
  rooms.create(ana, undefined)
  const code = ana.roomCode ?? ''
  const join = (name: string, clientId?: string): FakeConn => {
    const c = fakeConn(name, clientId)
    rooms.join(c, code, undefined)
    return c
  }
  const roomOf = (): Room => {
    const r = rooms.getRoom(code)
    if (!r) throw new Error('room is gone')
    return r
  }
  return { rooms, chat, budget, unavailable, removed, ana, code, join, roomOf }
}

describe('ChatService files', () => {
  it('sendFile is idempotent by id', () => {
    const { chat, ana, join, roomOf } = service()
    const ben = join('Ben')
    const id = msgId()
    expect(chat.sendFile(ben, id, fileMeta())).toEqual({ ok: true })
    const anaSeen = ana.sent.length
    ben.sent.length = 0

    expect(chat.sendFile(ben, id, fileMeta())).toEqual({ ok: true })
    expect(roomOf().messages.filter((m) => m.id === id)).toHaveLength(1)
    expect(ana.sent).toHaveLength(anaSeen)
    expect(ben.sent).toHaveLength(1)
    expect(ben.sent[0]).toMatchObject({ type: 'chat:message', message: { id, file: fileMeta() } })
  })

  it('refuses an id already used by someone else or by a text message', () => {
    const { chat, ana, join } = service()
    const ben = join('Ben')
    const fileId = msgId()
    chat.sendFile(ben, fileId, fileMeta())
    expect(chat.sendFile(ana, fileId, fileMeta())).toMatchObject({ ok: false, code: 'forbidden' })
    const textId = msgId()
    chat.send(ben, textId, 'hi')
    expect(chat.sendFile(ben, textId, fileMeta())).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it('keeps a reply link on a file message', () => {
    const { chat, ana, join, roomOf } = service()
    const ben = join('Ben')
    const question = msgId()
    chat.send(ana, question, 'send me the log')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta('app.log'), question)
    expect(roomOf().messageIndex.get(id)?.replyTo).toBe(question)
  })

  it('claim ignores other members files, text messages, deleted messages and unknown ids', () => {
    const { chat, ana, join, roomOf } = service()
    const ben = join('Ben')
    const cat = join('Cat')

    const catsFile = msgId()
    chat.sendFile(cat, catsFile, fileMeta())
    const text = msgId()
    chat.send(ben, text, 'just text')
    const deletedFile = msgId()
    chat.sendFile(ben, deletedFile, fileMeta())
    chat.delete(ben, deletedFile)

    for (const c of [ana, ben, cat]) c.sent.length = 0
    expect(chat.claim(ben, [catsFile, text, deletedFile, msgId()])).toEqual({ ok: true })

    for (const c of [ana, ben, cat]) expect(statuses(c)).toEqual([])
    expect(chat.isAvailable(roomOf(), catsFile)).toBe(cat)
    expect(chat.isAvailable(roomOf(), text)).toBeUndefined()
    expect(chat.isAvailable(roomOf(), deletedFile)).toBeUndefined()
  })

  it('claim by a member who is not in a room fails', () => {
    const { chat } = service()
    expect(chat.claim(fakeConn('Loner'), [msgId()])).toMatchObject({
      ok: false,
      code: 'not_in_room',
    })
  })

  it('claim does not announce a file that is already available', () => {
    const { chat, ana, join } = service()
    const ben = join('Ben')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta())
    ana.sent.length = 0
    chat.claim(ben, [id])
    expect(statuses(ana)).toEqual([])
  })

  it('deleting a file message clears its holder and fires fileUnavailable', () => {
    const { chat, unavailable, join, roomOf } = service()
    const ben = join('Ben')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta())
    expect(chat.isAvailable(roomOf(), id)).toBe(ben)

    chat.delete(ben, id)
    expect(chat.isAvailable(roomOf(), id)).toBeUndefined()
    expect(unavailable).toEqual([id])
    // The placeholder no longer tells what the file was.
    expect(roomOf().messageIndex.get(id)?.file).toBeUndefined()
  })

  it('a held file message trimmed out of the history clears its holder and fires fileUnavailable', () => {
    const { chat, ana, unavailable, join, roomOf } = service()
    const ben = join('Ben')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta())
    const message = roomOf().messageIndex.get(id)
    expect(unavailable).toEqual([])

    for (let i = 0; i < LIMITS.maxMessages; i++) chat.send(ana, msgId(), `m${String(i)}`)

    expect(roomOf().messageIndex.has(id)).toBe(false)
    expect(message?.holder).toBeUndefined()
    expect(unavailable).toEqual([id])
  })

  it('file name bytes count toward the content budget', () => {
    const { chat, budget, join } = service()
    const ben = join('Ben')
    const file = fileMeta('héllo wörld.txt')
    const id = msgId()
    chat.sendFile(ben, id, file)
    const expected = utf8ByteLength(file.name) + utf8ByteLength(file.type) + file.sha256.length
    expect(budget.usedBytes).toBe(expected)
    expect(utf8ByteLength(file.name)).toBeGreaterThan(file.name.length)

    chat.delete(ben, id)
    expect(budget.usedBytes).toBe(0)
  })

  it('refuses a file message that no longer fits the budget', () => {
    const { chat, budget, join, roomOf } = service(10)
    const ben = join('Ben')
    expect(chat.sendFile(ben, msgId(), fileMeta())).toMatchObject({
      ok: false,
      code: 'server_full',
    })
    expect(budget.usedBytes).toBe(0)
    expect(roomOf().messages).toHaveLength(0)
  })

  it('leaving with the only tab that holds a file makes it unavailable, other tabs of the member stay', () => {
    const { chat, rooms, ana, join, unavailable, roomOf } = service()
    const benId = randomUUID()
    const benA = join('Ben', benId)
    const benB = join('Ben', benId)
    const id = msgId()
    chat.sendFile(benA, id, fileMeta())
    for (const c of [ana, benB]) c.sent.length = 0

    rooms.leave(benA)
    expect(chat.isAvailable(roomOf(), id)).toBeUndefined()
    expect(unavailable).toEqual([id])
    for (const c of [ana, benB]) expect(statuses(c)).toEqual([{ id, available: false }])
    expect(roomOf().members.get(deriveMemberId(roomOf().code, benId))?.connections.size).toBe(1)
  })

  it('files of a removed member become unavailable', () => {
    const { chat, rooms, ana, join, unavailable, roomOf } = service()
    const ben = join('Ben')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta())
    ana.sent.length = 0
    const benMemberId = deriveMemberId(roomOf().code, ben.clientId ?? '')

    expect(rooms.remove(ana, benMemberId, false)).toEqual({ ok: true })
    expect(unavailable).toEqual([id])
    expect(statuses(ana)).toEqual([{ id, available: false }])
  })

  it('a deleted room fires connectionRemoved for every connection and fileUnavailable for held files', () => {
    const { chat, rooms, ana, join, unavailable, removed } = service()
    const benId = randomUUID()
    const benA = join('Ben', benId)
    const benB = join('Ben', benId)
    const id = msgId()
    chat.sendFile(benA, id, fileMeta())

    expect(rooms.deleteRoom(ana)).toEqual({ ok: true })
    expect(removed.sort()).toEqual([ana.id, benA.id, benB.id].sort())
    expect(unavailable).toEqual([id])
    // The room has ended; nobody is told about a file in it.
    expect(statuses(benB)).toEqual([])
  })

  it('joining another room goes through leaving the current one', () => {
    const { chat, rooms, ana, join, unavailable, removed } = service()
    const ben = join('Ben')
    const id = msgId()
    chat.sendFile(ben, id, fileMeta())

    expect(rooms.create(ben, undefined)).toEqual({ ok: true })
    expect(removed).toContain(ben.id)
    expect(unavailable).toEqual([id])
    expect(statuses(ana)).toEqual([{ id, available: false }])
  })

  it('a disconnect fires connectionRemoved once', () => {
    const { rooms, join, removed } = service()
    const ben = join('Ben')
    rooms.disconnect(ben)
    rooms.disconnect(ben)
    expect(removed).toEqual([ben.id])
  })
})
