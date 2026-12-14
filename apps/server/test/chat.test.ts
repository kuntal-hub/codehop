import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { LIMITS, ROOM_CODE_ALPHABET } from '@codeshare/shared'
import { loadConfig } from '../src/config'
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

describe('chat', () => {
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
