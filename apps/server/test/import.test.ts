import { afterEach, describe, expect, it } from 'vitest'
import { generateRoomCode, type ImportedMessage } from '@codeshare/shared'
import type { ServerConfig } from '../src/config'
import { deriveMemberId } from '../src/crypto'
import { sleep, startServer, testId, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

async function start(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  server = await startServer(overrides)
  return server
}

async function client(name: string): Promise<TestClient> {
  if (!server) throw new Error('no server')
  const c = await TestClient.ready(server.wsUrl, name)
  clients.push(c)
  return c
}

const imported = (id: string, authorName: string, text: string): ImportedMessage => ({
  id,
  authorName,
  text,
  createdAt: 1_700_000_000_000,
})

async function importRoom(host: TestClient) {
  host.send({ type: 'room:create', fromImport: true })
  return host.next('room:joined')
}

describe('room:import:chat', () => {
  it('adds the history to a room created from an export, in order, under the original names', async () => {
    await start()
    const ana = await client('Ana')
    const created = await importRoom(ana)
    const code = created.state.code
    const ids = [testId(), testId(), testId()]
    ana.send({
      type: 'room:import:chat',
      messages: [
        imported(ids[2] ?? '', 'Old Ben', 'third'),
        imported(ids[0] ?? '', 'Old Ana', 'first'),
        imported(ids[1] ?? '', 'Old Ben', 'second'),
      ],
    })
    for (let i = 0; i < 3; i++) await ana.next('chat:message')
    const room = server?.app.rooms.getRoom(code)
    expect(room?.messages.map((m) => m.text)).toEqual(['first', 'second', 'third'])
    // Placeholder authors: stable per name, never a real member.
    const benId = deriveMemberId(code, 'import:Old Ben')
    expect(room?.messages[1]?.authorId).toBe(benId)
    expect(room?.messages[2]?.authorId).toBe(benId)
    expect(room?.members.has(benId)).toBe(false)

    // Someone joining later sees it, and nobody can edit an imported message.
    const ben = await client('Ben')
    const joined = await ben.joinRoom(code)
    expect(joined.state.messages.map((m) => m.text)).toEqual(['first', 'second', 'third'])
    ana.send({ type: 'chat:edit', id: ids[0] ?? '', text: 'changed' })
    expect((await ana.next('room:error')).code).toBe('forbidden')
    // The host can still delete one.
    ana.send({ type: 'chat:delete', id: ids[0] ?? '' })
    await ben.next('chat:deleted')
  })

  it('is refused in an ordinary room, from a non-host, and after the import window', async () => {
    await start()
    const ana = await client('Ana')
    const plain = await ana.createRoom()
    ana.send({ type: 'room:import:chat', messages: [imported(testId(), 'X', 'nope')] })
    expect((await ana.next('room:error')).code).toBe('forbidden')

    const cat = await client('Cat')
    const created = await importRoom(cat)
    const ben = await client('Ben')
    await ben.joinRoom(created.state.code)
    ben.send({ type: 'room:import:chat', messages: [imported(testId(), 'X', 'nope')] })
    expect((await ben.next('room:error')).code).toBe('forbidden')

    const room = server?.app.rooms.getRoom(created.state.code)
    if (room) room.importUntil = Date.now() - 1
    cat.send({ type: 'room:import:chat', messages: [imported(testId(), 'X', 'late')] })
    expect((await cat.next('room:error')).code).toBe('forbidden')
    expect(server?.app.rooms.getRoom(plain.state.code)?.messages).toHaveLength(0)
  })

  it('counts against the content budget', async () => {
    await start({ contentBudgetBytes: 100 })
    const ana = await client('Ana')
    await importRoom(ana)
    ana.send({
      type: 'room:import:chat',
      messages: [imported(testId(), 'X', 'a'.repeat(60)), imported(testId(), 'X', 'b'.repeat(60))],
    })
    expect((await ana.next('room:error')).code).toBe('server_full')
    expect(server?.app.budget.usedBytes).toBe(0)
  })
})

describe('bulk chat frames', () => {
  it('lets many history frames through, but not without limit', async () => {
    await start()
    const ana = await client('Ana')
    const { code } = (await importRoom(ana)).state
    for (let i = 0; i < 160; i++) {
      ana.send({ type: 'room:import:chat', messages: [imported(testId(), 'X', `m${String(i)}`)] })
    }
    const err = await ana.next('room:error', 3000)
    expect(err.code).toBe('rate_limited')
    expect(server?.app.rooms.getRoom(code)?.messages).toHaveLength(150)
  })

  it('accepts a full-size restore batch (one frame under the 512 KB limit)', async () => {
    await start()
    const code = generateRoomCode()
    const ana = await client('Ana')
    const anaId = deriveMemberId(code, ana.clientId)
    ana.send({
      type: 'room:restore',
      code,
      snapshot: {
        createdAt: 1,
        settings: {
          maxParticipants: 10,
          joinMode: 'auto',
          exportPolicy: { mode: 'all', allowed: [] },
        },
        hostMemberId: anaId,
        members: [{ memberId: anaId, name: 'Ana', deviceLabel: 'x', joinedAt: 1, lastSeen: 1 }],
        tabs: [],
      },
    })
    await ana.next('room:joined')
    // Four 100 KB messages: the client's 400 KB batch size, plus the JSON around it.
    const messages = Array.from({ length: 4 }, () => ({
      id: testId(),
      authorId: anaId,
      authorName: 'Ana',
      text: 'x'.repeat(100 * 1024 - 10),
      createdAt: 1,
      version: 1,
    }))
    ana.send({ type: 'room:restore:chat', code, messages, tombstones: [] })
    await sleep(300)
    expect(ana.closeCode).toBeUndefined()
    expect(server?.app.rooms.getRoom(code)?.messages).toHaveLength(4)
  })
})
