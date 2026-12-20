import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { isValidRoomCode } from '@codehop/shared'
import type { ServerConfig } from '../src/config'
import { ORIGIN, sleep, startServer, TestClient, testId, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

async function boot(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  server = await startServer(overrides)
  return server
}

async function client(
  name: string,
  opts: Parameters<typeof TestClient.ready>[2] = {},
  id?: string,
) {
  if (!server) throw new Error('server not started')
  const c = await TestClient.ready(server.wsUrl, name, opts, id)
  clients.push(c)
  return c
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

describe('HTTP', () => {
  it('GET /health returns ok, bootId and uptime', async () => {
    const s = await boot()
    const res = await fetch(`${s.httpUrl}/health`, { headers: { Origin: ORIGIN } })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    const body = (await res.json()) as { ok: boolean; bootId: string; uptimeSec: number }
    expect(body.ok).toBe(true)
    expect(body.bootId).toBe(s.app.bootId)
    expect(body.uptimeSec).toBeGreaterThanOrEqual(0)
  })

  it('does not send CORS headers to unknown origins', async () => {
    const s = await boot()
    const res = await fetch(`${s.httpUrl}/health`, { headers: { Origin: 'https://evil.example' } })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('returns 404 for unknown paths', async () => {
    const s = await boot()
    expect((await fetch(`${s.httpUrl}/nope`)).status).toBe(404)
  })
})

describe('WebSocket origin check', () => {
  it('rejects upgrades from a disallowed origin', async () => {
    const s = await boot()
    await expect(TestClient.connect(s.wsUrl, { origin: 'https://evil.example' })).rejects.toThrow(
      /403/,
    )
  })

  it('rejects upgrades without an Origin header', async () => {
    const s = await boot()
    await expect(TestClient.connect(s.wsUrl, { origin: null })).rejects.toThrow(/403/)
  })

  it('rejects unknown upgrade paths', async () => {
    const s = await boot()
    await expect(TestClient.connect(s.wsUrl.replace('/control', '/nope'))).rejects.toThrow(/404/)
  })
})

describe('handshake', () => {
  it('requires hello before anything else', async () => {
    const s = await boot()
    const c = await TestClient.connect(s.wsUrl)
    clients.push(c)
    c.send({ type: 'room:create' })
    const err = await c.next('room:error')
    expect(err.code).toBe('hello_required')
  })

  it('welcome carries the bootId', async () => {
    const s = await boot()
    const c = await TestClient.connect(s.wsUrl)
    clients.push(c)
    c.send({ type: 'hello', clientId: c.clientId, name: 'Ana' })
    const w = await c.next('welcome')
    expect(w.bootId).toBe(s.app.bootId)
  })
})

describe('create and join', () => {
  it('creates a room with the creator as host', async () => {
    await boot()
    const ana = await client('Ana')
    const joined = await ana.createRoom({ maxParticipants: 4, joinMode: 'auto' })
    expect(isValidRoomCode(joined.state.code)).toBe(true)
    expect(joined.hostSecret).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/)
    expect(joined.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(joined.state.viewerRole).toBe('host')
    expect(joined.state.settings.maxParticipants).toBe(4)
    expect(joined.state.settings.exportPolicy.mode).toBe('all')
    expect(joined.state.members).toHaveLength(1)
    expect(joined.state.members[0]?.role).toBe('host')
    expect(joined.state.members[0]?.deviceLabel).toBe('Chrome on Windows')
    expect(joined.state.hostMemberId).toBe(joined.state.you)
  })

  it('lets a second client join by code and notifies the host', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    const joined = await ben.joinRoom(state.code)
    expect(joined.state.viewerRole).toBe('member')
    expect(joined.hostSecret).toBeUndefined()
    expect(joined.state.members.map((m) => m.name)).toEqual(['Ana', 'Ben'])
    const evt = await ana.next('member:joined')
    expect(evt.member.name).toBe('Ben')
    expect(evt.member.role).toBe('member')
  })

  it('never exposes clientIds to other members', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    await ben.joinRoom(state.code)
    await ana.next('member:joined')
    for (const frame of [...ana.raw, ...ben.raw]) {
      if (frame.includes('"welcome"')) continue
      expect(frame).not.toContain(ana.clientId)
      expect(frame).not.toContain(ben.clientId)
    }
  })

  it('reports an unknown room', async () => {
    await boot()
    const ben = await client('Ben')
    const err = await ben.joinExpectError('ZZZZZZ')
    expect(err.code).toBe('not_found')
    expect(err.requestType).toBe('room:join')
  })

  it('refuses to join a full room', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom({ maxParticipants: 2 })
    const ben = await client('Ben')
    await ben.joinRoom(state.code)
    const cat = await client('Cat')
    expect((await cat.joinExpectError(state.code)).code).toBe('full')
  })

  it('keeps someone in their room when the room they try to join is full', async () => {
    await boot()
    const ana = await client('Ana')
    const { state: full } = await ana.createRoom({ maxParticipants: 2 })
    const ben = await client('Ben')
    await ben.joinRoom(full.code)

    const cat = await client('Cat')
    const { state: own } = await cat.createRoom()
    const dee = await client('Dee')
    await dee.joinRoom(own.code)
    await cat.next('member:joined')

    expect((await cat.joinExpectError(full.code)).code).toBe('full')
    // Still in her own room: nobody saw her leave, and her messages reach it.
    await dee.expectNone('member:left')
    cat.send({ type: 'chat:send', id: testId(), text: 'still here' })
    expect((await dee.next('chat:message')).message.text).toBe('still here')
  })

  it('refuses creation when MAX_ROOMS is reached', async () => {
    await boot({ maxRooms: 1 })
    const ana = await client('Ana')
    await ana.createRoom()
    const ben = await client('Ben')
    ben.send({ type: 'room:create' })
    expect((await ben.next('room:error')).code).toBe('max_rooms')
  })

  it('reuses a presented session token and issues a new one otherwise', async () => {
    const s = await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const benId = randomUUID()
    const ben = await client('Ben', {}, benId)
    const first = await ben.joinRoom(state.code)
    await ben.close()

    const ben2 = await client('Ben', {}, benId)
    ben2.send({ type: 'room:join', code: state.code, sessionToken: first.sessionToken })
    expect((await ben2.next('room:joined')).sessionToken).toBe(first.sessionToken)

    const stranger = await TestClient.ready(s.wsUrl, 'Eve')
    clients.push(stranger)
    stranger.send({ type: 'room:join', code: state.code, sessionToken: first.sessionToken })
    expect((await stranger.next('room:joined')).sessionToken).not.toBe(first.sessionToken)
  })
})

describe('multiple connections per device', () => {
  it('treats two sockets with the same clientId as one member', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom({ maxParticipants: 2 })
    const benId = randomUUID()
    const benTab1 = await client('Ben', {}, benId)
    await benTab1.joinRoom(state.code)
    await ana.next('member:joined')

    // The second tab of the same device doesn't take a second seat.
    const benTab2 = await client('Ben', {}, benId)
    const joined = await benTab2.joinRoom(state.code)
    expect(joined.state.members).toHaveLength(2)
    expect((await ana.next('member:updated')).member.online).toBe(true)
    await ana.expectNone('member:joined')

    // Closing one tab keeps Ben online.
    await benTab1.close()
    await ana.expectNone('member:updated')
    await benTab2.close()
    const offline = await ana.next('member:updated')
    expect(offline.member.name).toBe('Ben')
    expect(offline.member.online).toBe(false)
  })
})

describe('leave, disconnect and idle expiry', () => {
  it('broadcasts member:left when a member leaves', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    const benJoined = await ben.joinRoom(state.code)
    await ana.next('member:joined')
    ben.send({ type: 'room:leave' })
    const left = await ana.next('member:left')
    expect(left.memberId).toBe(benJoined.state.you)
  })

  it('marks a disconnected member offline but keeps them listed', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    await ben.joinRoom(state.code)
    await ana.next('member:joined')
    await ben.close()
    const upd = await ana.next('member:updated')
    expect(upd.member.online).toBe(false)
  })

  it('destroys the room ROOM_IDLE_TTL after the last member disconnects', async () => {
    const s = await boot({ roomIdleTtlMs: 100 })
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    await ana.close()
    expect(s.app.rooms.getRoom(state.code)).toBeDefined()
    await sleep(200)
    expect(s.app.rooms.getRoom(state.code)).toBeUndefined()
    expect(s.app.rooms.isRecentlyDeleted(state.code)).toBe(true)
    const ben = await client('Ben')
    expect((await ben.joinExpectError(state.code)).code).toBe('not_found')
  })

  it('a refresh within the grace period keeps the room alive', async () => {
    const s = await boot({ roomIdleTtlMs: 150 })
    const anaId = randomUUID()
    const ana = await client('Ana', {}, anaId)
    const { state } = await ana.createRoom()
    await ana.close()
    await sleep(50)
    const again = await client('Ana', {}, anaId)
    const joined = await again.joinRoom(state.code)
    expect(joined.state.viewerRole).toBe('host')
    await sleep(200)
    expect(s.app.rooms.getRoom(state.code)).toBeDefined()
  })
})

describe('rename', () => {
  it('broadcasts the new name', async () => {
    await boot()
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    await ben.joinRoom(state.code)
    await ana.next('member:joined')
    ben.send({ type: 'me:rename', name: 'Benjamin' })
    expect((await ana.next('member:updated')).member.name).toBe('Benjamin')
  })
})

describe('IP privacy', () => {
  const HOST_IP = '203.0.113.10'
  const BEN_IP = '198.51.100.20'
  const CAT_IP = '192.0.2.30'

  it('sends IPs to the host only', async () => {
    await boot({ trustProxyHops: 1 })
    const ana = await client('Ana', { ip: HOST_IP })
    const { state } = await ana.createRoom()
    const ben = await client('Ben', { ip: BEN_IP })
    await ben.joinRoom(state.code)
    const cat = await client('Cat', { ip: CAT_IP })
    await cat.joinRoom(state.code)
    cat.send({ type: 'me:rename', name: 'Catherine' })
    await ben.next('member:joined')
    await ben.next('member:updated')
    await cat.close()
    await ben.next('member:updated')

    // The host sees everyone's IP.
    const benJoin = await ana.next('member:joined')
    expect('ip' in benJoin.member && benJoin.member.ip).toBe(BEN_IP)
    const catJoin = await ana.next('member:joined')
    expect('ip' in catJoin.member && catJoin.member.ip).toBe(CAT_IP)

    // Non-hosts never receive an IP in any frame.
    for (const c of [ben, cat]) {
      for (const frame of c.raw) {
        expect(frame).not.toMatch(/"ip"/)
        for (const ip of [HOST_IP, BEN_IP, CAT_IP]) expect(frame).not.toContain(ip)
      }
    }
  })

  it('uses only the trusted (right-most) X-Forwarded-For entry', async () => {
    await boot({ trustProxyHops: 1 })
    const ana = await client('Ana', { ip: '10.0.0.1' })
    const { state } = await ana.createRoom()
    const ben = await client('Ben', { ip: '6.6.6.6, 198.51.100.20' })
    await ben.joinRoom(state.code)
    const evt = await ana.next('member:joined')
    expect('ip' in evt.member && evt.member.ip).toBe('198.51.100.20')
  })
})

describe('rate limits and validation', () => {
  it('limits room creation to 5 per minute per IP', async () => {
    await boot({ trustProxyHops: 1 })
    for (let i = 0; i < 5; i++) {
      const c = await client(`C${String(i)}`, { ip: '198.51.100.1' })
      await c.createRoom()
    }
    const sixth = await client('C6', { ip: '198.51.100.1' })
    sixth.send({ type: 'room:create' })
    expect((await sixth.next('room:error')).code).toBe('rate_limited')
    const other = await client('Other', { ip: '198.51.100.2' })
    await other.createRoom()
  })

  it('limits failed code attempts to 10 per minute per IP', async () => {
    await boot({ trustProxyHops: 1 })
    const ana = await client('Ana', { ip: '203.0.113.1' })
    const { state } = await ana.createRoom()
    const guesser = await client('Guess', { ip: '198.51.100.9' })
    for (let i = 0; i < 10; i++) {
      expect((await guesser.joinExpectError('ZZZZZZ')).code).toBe('not_found')
    }
    // Even a correct code is refused once the budget is used up.
    expect((await guesser.joinExpectError(state.code)).code).toBe('rate_limited')
    const honest = await client('Honest', { ip: '198.51.100.10' })
    await honest.joinRoom(state.code)
  })

  it('rejects invalid messages and disconnects after 20 per minute', async () => {
    await boot()
    const c = await client('Bad')
    c.send('not json')
    expect((await c.next('room:error')).code).toBe('invalid_message')
    c.send({ type: 'room:join', code: 'nope' } as never)
    expect((await c.next('room:error')).code).toBe('invalid_message')
    for (let i = 0; i < 18; i++) c.send('{"type":"bogus"}')
    expect(await c.closed).toBe(1008)
  })

  it('applies the general per-socket message limit', async () => {
    await boot()
    const c = await client('Chatty')
    for (let i = 0; i < 40; i++) c.send({ type: 'heartbeat' })
    expect((await c.next('room:error')).code).toBe('rate_limited')
  })

  it('file:signal frames use their own limit of 200 a minute', async () => {
    await boot()
    const c = await client('Signaller')
    const signal = {
      type: 'file:signal',
      transferId: '01JF8ZK3Q4M5N6P7R8S9T0V1W2',
      signal: { kind: 'end-of-candidates' },
    } as const
    // Far past the general limit, and none of it is rate limited (the transfer is just unknown).
    for (let i = 0; i < 200; i++) c.send(signal)
    for (let i = 0; i < 200; i++) expect((await c.next('room:error')).code).not.toBe('rate_limited')

    c.send(signal)
    expect((await c.next('room:error')).code).toBe('rate_limited')
  })
})
