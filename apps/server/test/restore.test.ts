import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ROOM_SETTINGS,
  TAB_TEXT_FIELD,
  collabDocName,
  generateRoomCode,
  type ChatMessage,
  type RestoreSnapshot,
  type TabMeta,
} from '@codeshare/shared'
import { TEST_RESTART_PATH } from '../src/app'
import type { ServerConfig } from '../src/config'
import { deriveMemberId, hostSecretFor } from '../src/crypto'
import { NO_HOST } from '../src/rooms/RoomManager'
import { CollabClient, eventually } from './collabHelpers'
import { sleep, startServer, testId, TestClient, type TestServer } from './helpers'

const KEY = 'test-host-secret-key-0123456789abcdef'

let server: TestServer | undefined
const clients: TestClient[] = []
const collabs: CollabClient[] = []

afterEach(async () => {
  for (const c of collabs.splice(0)) c.destroy()
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

async function start(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  server = await startServer({ hostSecretKey: KEY, ...overrides })
  return server
}

async function client(name: string, clientId?: string, ip?: string): Promise<TestClient> {
  if (!server) throw new Error('no server')
  const c = await TestClient.ready(server.wsUrl, name, ip !== undefined ? { ip } : {}, clientId)
  clients.push(c)
  return c
}

function collab(): CollabClient {
  if (!server) throw new Error('no server')
  const c = new CollabClient(server.httpUrl)
  collabs.push(c)
  return c
}

function serverText(code: string, tabId: string): string | undefined {
  return server?.app.collab.hocuspocus.documents
    .get(collabDocName(code, tabId))
    ?.getText(TAB_TEXT_FIELD)
    .toString()
}

const T0 = 1_700_000_000_000

function snapshot(
  code: string,
  members: { clientId: string; name: string }[],
  extra: Partial<RestoreSnapshot> = {},
): RestoreSnapshot {
  return {
    createdAt: T0,
    settings: structuredClone(DEFAULT_ROOM_SETTINGS),
    hostMemberId: deriveMemberId(code, members[0]?.clientId ?? 'x'),
    members: members.map((m, i) => ({
      memberId: deriveMemberId(code, m.clientId),
      name: m.name,
      deviceLabel: 'Chrome on Windows',
      joinedAt: T0 + i,
      lastSeen: T0 + 1000,
    })),
    tabs: [],
    ...extra,
  }
}

function message(id: string, authorId: string, text: string, version = 1): ChatMessage {
  return { id, authorId, authorName: 'Ana', text, createdAt: T0, version }
}

function tabMeta(ownerId: string, title: string, createdAt: number, locked = false): TabMeta {
  return {
    id: testId(),
    title,
    language: 'typescript',
    ownerId,
    createdAt,
    ...(locked ? { lockedBy: ownerId } : {}),
  }
}

describe('server restart (§9)', () => {
  it('rebuilds chat, tabs, locks and the host from the clients after a real restart', async () => {
    const first = await start()
    const port = Number(new URL(first.httpUrl).port)
    const ana = await client('Ana')
    const created = await ana.createRoom({ maxParticipants: 6 })
    const code = created.state.code
    const anaId = created.state.you
    const anaSecret = created.hostSecret ?? ''
    const ben = await client('Ben')
    const benJoined = await ben.joinRoom(code)
    const benId = benJoined.state.you

    // Chat from both, one edited and one deleted.
    const m1 = testId()
    const m2 = testId()
    const m3 = testId()
    ana.send({ type: 'chat:send', id: m1, text: 'hello' })
    ben.send({ type: 'chat:send', id: m2, text: 'hi Ana' })
    ana.send({ type: 'chat:send', id: m3, text: 'oops' })
    for (let i = 0; i < 3; i++) await ben.next('chat:message')
    ben.send({ type: 'chat:edit', id: m2, text: 'hi Ana!' })
    await ana.next('chat:edited')
    ana.send({ type: 'chat:delete', id: m3 })
    await ben.next('chat:deleted')

    // Two tabs: Ana's (locked) and Ben's.
    const tabA = testId()
    const tabB = testId()
    ana.send({ type: 'tab:create', id: tabA, title: 'a.ts', language: 'typescript' })
    await ben.next('tab:created')
    ben.send({ type: 'tab:create', id: tabB, title: 'b.py', language: 'python' })
    await ana.next('tab:created')
    const anaA = await collab().openTab(code, tabA, created.sessionToken)
    const benB = await collab().openTab(code, tabB, benJoined.sessionToken)
    const benA = await collab().openTab(code, tabA, benJoined.sessionToken)
    const anaB = await collab().openTab(code, tabB, created.sessionToken)
    anaA.text.insert(0, 'const a = 1')
    benB.text.insert(0, 'print("b")')
    await eventually(() => {
      expect(benA.text.toString()).toBe('const a = 1')
      expect(anaB.text.toString()).toBe('print("b")')
    })
    ana.send({ type: 'tab:lock', id: tabA })
    await ben.next('tab:updated')

    // What each browser keeps: its own view of the room (only the host's has the secret).
    const anaSnapshot: RestoreSnapshot = {
      createdAt: created.state.createdAt,
      settings: created.state.settings,
      hostMemberId: anaId,
      hostSecret: anaSecret,
      members: [
        { memberId: anaId, name: 'Ana', deviceLabel: 'x', joinedAt: T0, lastSeen: T0 },
        { memberId: benId, name: 'Ben', deviceLabel: 'x', joinedAt: T0 + 1, lastSeen: T0 },
      ],
      tabs: [
        {
          id: tabA,
          title: 'a.ts',
          language: 'typescript',
          ownerId: anaId,
          lockedBy: anaId,
          createdAt: 1,
        },
        { id: tabB, title: 'b.py', language: 'python', ownerId: benId, createdAt: 2 },
      ],
      blocked: { memberIds: [], ips: [] },
    }
    const { createdAt, settings, hostMemberId, members, tabs } = anaSnapshot
    const benSnapshot: RestoreSnapshot = { createdAt, settings, hostMemberId, members, tabs }
    const history: ChatMessage[] = [
      message(m1, anaId, 'hello'),
      { ...message(m2, benId, 'hi Ana!', 2), authorName: 'Ben', editedAt: T0 },
      // Browsers keep deleted messages as placeholders.
      { ...message(m3, anaId, '', 2), deleted: true },
    ]

    // Restart on the same port. Every socket drops; the clients keep their copies.
    for (const c of collabs.splice(0)) c.destroy()
    await Promise.all(clients.splice(0).map((c) => c.close()))
    const oldBoot = first.app.bootId
    await first.close()
    await start({ port })
    expect(server?.app.bootId).not.toBe(oldBoot)

    // Ben is back first. Nobody is host until Ana proves it.
    const ben2 = await client('Ben', ben.clientId)
    ben2.send({ type: 'room:restore', code, snapshot: benSnapshot })
    const benBack = await ben2.next('room:joined')
    expect(benBack.state.viewerRole).toBe('member')
    expect(benBack.state.hostMemberId).toBe(NO_HOST)
    expect(benBack.state.tabs.map((t) => t.id)).toEqual([tabA, tabB])
    expect(benBack.state.tabs[0]?.lockedBy).toBe(anaId)
    ben2.send({ type: 'room:restore:chat', code, messages: history, tombstones: [m3] })

    // Ben's editor reconnects with its copies and fills both tabs, even the locked one.
    await collab().openTab(code, tabA, benBack.sessionToken, benA.doc)
    const benB2 = await collab().openTab(code, tabB, benBack.sessionToken, benB.doc)
    await eventually(() => {
      expect(serverText(code, tabA)).toBe('const a = 1')
      expect(serverText(code, tabB)).toBe('print("b")')
    })

    const ana2 = await client('Ana', ana.clientId)
    ana2.send({ type: 'room:restore', code, snapshot: anaSnapshot })
    const anaBack = await ana2.next('room:joined')
    expect(anaBack.state.viewerRole).toBe('host')
    expect(anaBack.hostSecret).toBe(anaSecret)
    const changed = await ben2.next('host:changed')
    expect(changed.hostMemberId).toBe(anaId)
    ana2.send({ type: 'room:restore:chat', code, messages: history, tombstones: [m3] })

    // Ana's copies merge with what Ben restored; nothing is duplicated.
    const anaA2 = await collab().openTab(code, tabA, anaBack.sessionToken, anaA.doc)
    await collab().openTab(code, tabB, anaBack.sessionToken, anaB.doc)
    await sleep(100)
    expect(serverText(code, tabA)).toBe('const a = 1')
    expect(serverText(code, tabB)).toBe('print("b")')

    // The lock holds again once content is back: Ben's edit to Ana's tab doesn't land.
    const benA3 = await collab().openTab(code, tabA, benBack.sessionToken)
    benA3.text.insert(0, 'HACK ')
    await sleep(200)
    expect(serverText(code, tabA)).toBe('const a = 1')
    expect(anaA2.text.toString()).toBe('const a = 1')
    // Ben's own tab is still his to edit.
    benB2.text.insert(benB2.text.length, '\n')
    await eventually(() => {
      expect(serverText(code, tabB)).toBe('print("b")\n')
    })

    // Someone joining now sees the restored history, with the deletion and edit applied.
    const cat = await client('Cat')
    const catJoined = await cat.joinRoom(code)
    const byId = new Map(catJoined.state.messages.map((m) => [m.id, m]))
    expect(byId.get(m1)?.text).toBe('hello')
    expect(byId.get(m2)?.text).toBe('hi Ana!')
    expect(byId.get(m3)?.deleted).toBe(true)
    expect(catJoined.state.hostMemberId).toBe(anaId)
  })

  it('lets the server-side test restart wipe everything and change the boot id', async () => {
    const s = await start({ enableTestReset: true })
    const ana = await client('Ana')
    await ana.createRoom()
    const before = s.app.bootId
    const res = await fetch(`${s.httpUrl}${TEST_RESTART_PATH}`, { method: 'POST' })
    expect(res.status).toBe(204)
    await ana.closed
    expect(s.app.bootId).not.toBe(before)
    expect(s.app.rooms.roomCount).toBe(0)
  })

  it('has no test restart endpoint unless enabled', async () => {
    const s = await start()
    const res = await fetch(`${s.httpUrl}${TEST_RESTART_PATH}`, { method: 'POST' })
    expect(res.status).toBe(404)
  })
})

describe('room:restore', () => {
  it('reports the restore window in the welcome', async () => {
    const s = await start({ restoreWindowMs: 90_000 })
    const c = await TestClient.connect(s.wsUrl)
    clients.push(c)
    c.send({ type: 'hello', clientId: c.clientId, name: 'Ana' })
    const welcome = await c.next('welcome')
    expect(welcome.restoreWindowSec).toBe(90)
  })

  it('refuses rooms after the restore window, and rooms deleted on purpose', async () => {
    await start({ restoreWindowMs: 0 })
    const ana = await client('Ana')
    const code = generateRoomCode()
    ana.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, [{ clientId: ana.clientId, name: 'Ana' }]),
    })
    expect((await ana.next('room:error')).code).toBe('not_found')
    await server?.close()

    await start()
    const ben = await client('Ben')
    const created = await ben.createRoom()
    const deleted = created.state.code
    ben.send({ type: 'admin:delete-room' })
    await ben.next('room:ended')
    ben.send({
      type: 'room:restore',
      code: deleted,
      snapshot: snapshot(deleted, [{ clientId: ben.clientId, name: 'Ben' }]),
    })
    expect((await ben.next('room:error')).code).toBe('not_found')
  })

  it('treats a restore into a live room as an ordinary join', async () => {
    await start()
    const ana = await client('Ana')
    const created = await ana.createRoom({ joinMode: 'ask' })
    const code = created.state.code
    const ben = await client('Ben')
    ben.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, [{ clientId: ben.clientId, name: 'Ben' }], {
        settings: { ...DEFAULT_ROOM_SETTINGS, joinMode: 'auto' },
      }),
    })
    // Ask mode still applies, and Ben's snapshot changed nothing.
    await ben.next('room:waiting')
    await ana.next('join:request')
    expect(server?.app.rooms.getRoom(code)?.settings.joinMode).toBe('ask')
  })

  it('only trusts a genuine host secret, and the newest one wins', async () => {
    await start()
    const code = generateRoomCode()
    const ana = await client('Ana')
    const ben = await client('Ben')
    const cat = await client('Cat')
    const people = [
      { clientId: ana.clientId, name: 'Ana' },
      { clientId: ben.clientId, name: 'Ben' },
      { clientId: cat.clientId, name: 'Cat' },
    ]
    const id = (c: TestClient) => deriveMemberId(code, c.clientId)

    // Cat forges a secret: she joins as a plain member.
    cat.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, {
        hostMemberId: id(cat),
        hostSecret: `9.${'A'.repeat(43)}`,
      }),
    })
    const catBack = await cat.next('room:joined')
    expect(catBack.state.viewerRole).toBe('member')
    expect(catBack.hostSecret).toBeUndefined()

    // Ben was host until he handed over (epoch 1 → Ana got epoch 2). His old secret is genuine...
    ben.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, { hostSecret: hostSecretFor(KEY, code, id(ben), 1) }),
    })
    expect((await ben.next('room:joined')).state.viewerRole).toBe('host')
    // ...but Ana's newer one beats it.
    ana.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, { hostSecret: hostSecretFor(KEY, code, id(ana), 2) }),
    })
    expect((await ana.next('room:joined')).state.viewerRole).toBe('host')
    expect((await ben.next('host:changed')).hostMemberId).toBe(id(ana))

    // A secret for someone else's memberId proves nothing.
    const dan = await client('Dan')
    dan.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, { hostSecret: hostSecretFor(KEY, code, id(ana), 3) }),
    })
    expect((await dan.next('room:joined')).state.viewerRole).toBe('member')
    expect(server?.app.rooms.getRoom(code)?.hostMemberId).toBe(id(ana))
  })

  it("applies the returning host's settings and blocklist, removing blocked members", async () => {
    await start({ trustProxyHops: 1 })
    const code = generateRoomCode()
    const ana = await client('Ana', undefined, '10.0.0.1')
    const ben = await client('Ben', undefined, '10.0.0.2')
    const eve = await client('Eve', undefined, '10.0.0.66')
    const people = [
      { clientId: ana.clientId, name: 'Ana' },
      { clientId: ben.clientId, name: 'Ben' },
    ]
    for (const c of [ben, eve]) {
      c.send({ type: 'room:restore', code, snapshot: snapshot(code, people) })
      await c.next('room:joined')
    }
    const anaId = deriveMemberId(code, ana.clientId)
    ana.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, {
        settings: { ...DEFAULT_ROOM_SETTINGS, maxParticipants: 3, joinMode: 'ask' },
        hostSecret: hostSecretFor(KEY, code, anaId, 0),
        blocked: { memberIds: [], ips: ['10.0.0.66'] },
      }),
    })
    const anaBack = await ana.next('room:joined')
    expect(anaBack.state.viewerRole).toBe('host')
    if (anaBack.state.viewerRole !== 'host') throw new Error('unreachable')
    expect(anaBack.state.blocked.ips).toEqual(['10.0.0.66'])
    expect(anaBack.state.settings.joinMode).toBe('ask')
    expect(anaBack.state.members.map((m) => m.name).sort()).toEqual(['Ana', 'Ben'])
    await eve.next('removed')
    expect((await ben.next('room:settings')).settings.maxParticipants).toBe(3)
  })

  it('keeps members known from snapshots, who skip ask mode when they return', async () => {
    await start()
    const code = generateRoomCode()
    const ana = await client('Ana')
    const ben = await client('Ben')
    const anaId = deriveMemberId(code, ana.clientId)
    const people = [
      { clientId: ana.clientId, name: 'Ana' },
      { clientId: ben.clientId, name: 'Ben' },
    ]
    ana.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, people, {
        settings: { ...DEFAULT_ROOM_SETTINGS, joinMode: 'ask' },
        hostSecret: hostSecretFor(KEY, code, anaId, 0),
      }),
    })
    const anaBack = await ana.next('room:joined')
    const benView = anaBack.state.members.find((m) => m.name === 'Ben')
    expect(benView?.online).toBe(false)
    // Ben refreshed (no snapshot): a plain join, but he's a known member, so no waiting.
    expect((await ben.joinRoom(code)).state.viewerRole).toBe('member')
  })

  it('hands the host role over only once the restore window has closed', async () => {
    await start({ restoreWindowMs: 400, hostTransferMs: 50 })
    const code = generateRoomCode()
    const ben = await client('Ben')
    ben.send({
      type: 'room:restore',
      code,
      snapshot: snapshot(code, [
        { clientId: 'ana-never-came-back', name: 'Ana' },
        { clientId: ben.clientId, name: 'Ben' },
      ]),
    })
    await ben.next('room:joined')
    await ben.expectNone('host:changed', 200)
    const changed = await ben.next('host:changed', 1000)
    expect(changed.hostMemberId).toBe(deriveMemberId(code, ben.clientId))
    expect(changed.view.viewerRole).toBe('host')
  })

  it('keeps the 10 earliest tabs when snapshots disagree', async () => {
    await start()
    const code = generateRoomCode()
    const ana = await client('Ana')
    const ben = await client('Ben')
    const anaId = deriveMemberId(code, ana.clientId)
    const people = [
      { clientId: ana.clientId, name: 'Ana' },
      { clientId: ben.clientId, name: 'Ben' },
    ]
    const anaTabs = Array.from({ length: 8 }, (_, i) =>
      tabMeta(anaId, `a${String(i)}`, 100 + i * 2),
    )
    const benTabs = Array.from({ length: 4 }, (_, i) =>
      tabMeta(anaId, `b${String(i)}`, 101 + i * 2),
    )
    ana.send({ type: 'room:restore', code, snapshot: snapshot(code, people, { tabs: anaTabs }) })
    await ana.next('room:joined')
    ben.send({ type: 'room:restore', code, snapshot: snapshot(code, people, { tabs: benTabs }) })
    const benBack = await ben.next('room:joined')
    expect(benBack.state.tabs.map((t) => t.title)).toEqual([
      'a0',
      'b0',
      'a1',
      'b1',
      'a2',
      'b2',
      'a3',
      'b3',
      'a4',
      'a5',
    ])
    await ana.next('tab:closed')
  })
})

describe('room:restore:chat', () => {
  async function restoredPair() {
    await start()
    const code = generateRoomCode()
    const ana = await client('Ana')
    const ben = await client('Ben')
    const people = [
      { clientId: ana.clientId, name: 'Ana' },
      { clientId: ben.clientId, name: 'Ben' },
    ]
    for (const c of [ana, ben]) {
      c.send({ type: 'room:restore', code, snapshot: snapshot(code, people) })
      await c.next('room:joined')
    }
    return { code, ana, ben, anaId: deriveMemberId(code, ana.clientId) }
  }

  it('merges histories: union by id, higher version wins, deletions win', async () => {
    const { code, ana, ben, anaId } = await restoredPair()
    const [a, b, c, d] = [testId(), testId(), testId(), testId()]
    ana.send({
      type: 'room:restore:chat',
      code,
      messages: [message(a, anaId, 'a v1'), message(b, anaId, 'b v3', 3), message(c, anaId, 'c')],
      tombstones: [],
    })
    expect((await ben.next('chat:message')).message.id).toBe(a)
    ben.send({
      type: 'room:restore:chat',
      code,
      messages: [
        message(a, anaId, 'a v2', 2),
        message(b, anaId, 'b v2', 2),
        message(d, anaId, 'd'),
      ],
      tombstones: [c],
    })
    const edited = await ana.next('chat:edited')
    expect(edited.message.text).toBe('a v2')
    expect((await ana.next('chat:deleted')).id).toBe(c)

    const room = server?.app.rooms.getRoom(code)
    expect(room?.messages.map((m) => [m.id, m.deleted ? null : m.text])).toEqual([
      [a, 'a v2'],
      [b, 'b v3'],
      [c, null],
      [d, 'd'],
    ])
    // A deleted id can't come back in a later batch.
    ana.send({
      type: 'room:restore:chat',
      code,
      messages: [message(c, anaId, 'c', 9)],
      tombstones: [],
    })
    await sleep(100)
    expect(room?.messageIndex.get(c)?.deleted).toBe(true)
  })

  it('is refused once the room is no longer being restored', async () => {
    await start()
    const ana = await client('Ana')
    const created = await ana.createRoom()
    ana.send({
      type: 'room:restore:chat',
      code: created.state.code,
      messages: [message(testId(), created.state.you, 'fake')],
      tombstones: [],
    })
    expect((await ana.next('room:error')).code).toBe('forbidden')
  })

  it('is not slowed down by the per-socket message rate limit', async () => {
    const { code, ana, anaId } = await restoredPair()
    for (let i = 0; i < 60; i++) {
      ana.send({
        type: 'room:restore:chat',
        code,
        messages: [message(testId(), anaId, `m${String(i)}`)],
        tombstones: [],
      })
    }
    await eventually(() => {
      expect(server?.app.rooms.getRoom(code)?.messages).toHaveLength(60)
    })
    await ana.expectNone('room:error')
  })
})

describe('content budget', () => {
  it('refuses new chat and tabs once the server is full, and frees space on delete', async () => {
    await start({ contentBudgetBytes: 100 })
    const ana = await client('Ana')
    await ana.createRoom()
    const first = testId()
    ana.send({ type: 'chat:send', id: first, text: 'x'.repeat(80) })
    await ana.next('chat:message')
    ana.send({ type: 'chat:send', id: testId(), text: 'y'.repeat(30) })
    const err = await ana.next('room:error')
    expect(err.code).toBe('server_full')

    ana.send({
      type: 'tab:create',
      id: testId(),
      title: 'a.ts',
      language: 'typescript',
      content: 'z'.repeat(30),
    })
    expect((await ana.next('room:error')).code).toBe('server_full')

    ana.send({ type: 'chat:delete', id: first })
    await ana.next('chat:deleted')
    ana.send({ type: 'chat:send', id: testId(), text: 'y'.repeat(30) })
    await ana.next('chat:message')
    expect(server?.app.budget.usedBytes).toBeLessThanOrEqual(100)
  })

  it('stops editors adding text past the budget, and counts it back when a tab closes', async () => {
    await start({ contentBudgetBytes: 50 })
    const ana = await client('Ana')
    const created = await ana.createRoom()
    const code = created.state.code
    const tabId = testId()
    ana.send({ type: 'tab:create', id: tabId, title: 'a.ts', language: 'typescript' })
    await ana.next('tab:created')
    const tab = await collab().openTab(code, tabId, created.sessionToken)
    tab.text.insert(0, 'a'.repeat(40))
    await eventually(() => {
      expect(serverText(code, tabId)).toHaveLength(40)
    })
    expect(server?.app.budget.usedBytes).toBe(40)
    tab.text.insert(40, 'b'.repeat(20))
    await eventually(() => {
      expect(tab.rejections).toContain('server_full')
    })
    expect(serverText(code, tabId)).toHaveLength(40)

    ana.send({ type: 'tab:close', id: tabId })
    await ana.next('tab:closed')
    await eventually(() => {
      expect(server?.app.budget.usedBytes).toBe(0)
    })
  })

  it('counts seeded tab content', async () => {
    await start()
    const ana = await client('Ana')
    await ana.createRoom()
    ana.send({
      type: 'tab:create',
      id: testId(),
      title: 'a.ts',
      language: 'typescript',
      content: 'hello',
    })
    await ana.next('tab:created')
    await eventually(() => {
      expect(server?.app.budget.usedBytes).toBe(5)
    })
  })
})
