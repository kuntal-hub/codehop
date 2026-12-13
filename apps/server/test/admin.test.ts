import { afterEach, describe, expect, it } from 'vitest'
import type { ServerConfig } from '../src/config'
import { loadConfig } from '../src/config'
import { sleep, startServer, TestClient, testId, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

afterEach(async () => {
  for (const c of clients.splice(0)) await c.close().catch(() => undefined)
  await server?.close()
  server = undefined
})

async function start(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  // trustProxyHops 1 lets each test client pick its IP via X-Forwarded-For.
  server = await startServer({ trustProxyHops: 1, ...overrides })
  return server
}

async function client(name: string, ip: string, clientId?: string): Promise<TestClient> {
  if (!server) throw new Error('server not started')
  const c = await TestClient.ready(server.wsUrl, name, { ip }, clientId)
  clients.push(c)
  return c
}

/** Ana hosts; Ben and Cat join (auto mode unless `ask`). */
async function room(opts: { ask?: boolean; config?: Partial<ServerConfig> } = {}) {
  await start(opts.config)
  const ana = await client('Ana', '10.0.0.1')
  const created = await ana.createRoom(opts.ask ? { joinMode: 'ask' } : undefined)
  const code = created.state.code
  return { ana, code, created }
}

async function joinAll(code: string, ...people: TestClient[]): Promise<void> {
  for (const p of people) await p.joinRoom(code)
}

/** Every key in a parsed JSON value, at any depth. */
function hasKeyDeep(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((v) => hasKeyDeep(v, key))
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => k === key || hasKeyDeep(v, key))
  }
  return false
}

function framesWithIp(frames: string[]): string[] {
  return frames.filter((f) => hasKeyDeep(JSON.parse(f), 'ip') || f.includes('10.0.0.'))
}

describe('remove and block', () => {
  it('removes a member, who then cannot rejoin from that device', async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const cat = await client('Cat', '10.0.0.3')
    const { state } = await ben.joinRoom(code)
    await cat.joinRoom(code)

    ana.send({ type: 'admin:remove', memberId: state.you, blockIp: false })
    expect((await ben.next('removed')).code).toBe(code)
    expect((await cat.next('member:left')).memberId).toBe(state.you)
    expect((await ana.next('member:left')).memberId).toBe(state.you)

    // The removed socket is out of the room: chat is refused.
    ben.send({ type: 'chat:send', id: testId(), text: 'still here?' })
    expect((await ben.next('room:error')).code).toBe('not_in_room')

    // Same device on a new socket: blocked. A different device on the same network: fine.
    const benAgain = await client('Ben', '10.0.0.2', ben.clientId)
    expect((await benAgain.joinExpectError(code)).code).toBe('blocked')
    const neighbour = await client('Dee', '10.0.0.2')
    await neighbour.joinRoom(code)
  })

  it('remove & block IP stops newcomers from that network but keeps members already in', async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const cat = await client('Cat', '10.0.0.2') // same network as Ben, already in
    const { state } = await ben.joinRoom(code)
    await cat.joinRoom(code)

    ana.send({ type: 'admin:remove', memberId: state.you, blockIp: true })
    await ben.next('removed')

    const stranger = await client('Eve', '10.0.0.2')
    expect((await stranger.joinExpectError(code)).code).toBe('blocked')
    // Cat refreshes (new socket, same device): still allowed.
    await cat.close()
    const catAgain = await client('Cat', '10.0.0.2', cat.clientId)
    await catAgain.joinRoom(code)
  })

  it("releases the removed member's locks at once and keeps their tabs", async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const { state } = await ben.joinRoom(code)
    const id = testId()
    ben.send({ type: 'tab:create', id, title: 'b.ts', language: 'typescript' })
    await ben.next('tab:created')
    ben.send({ type: 'tab:lock', id })
    expect((await ana.next('tab:updated')).tab.lockedBy).toBe(state.you)

    ana.send({ type: 'admin:remove', memberId: state.you, blockIp: false })
    const unlocked = await ana.next('tab:updated')
    expect(unlocked.tab.id).toBe(id)
    expect(unlocked.tab.lockedBy).toBeUndefined()
    await ana.expectNone('tab:closed')
  })

  it('only the host can moderate, and the host cannot remove themselves', async () => {
    const { ana, code, created } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    ben.send({ type: 'room:join', code })
    const { request } = await ana.next('join:request')
    ana.send({ type: 'admin:approve', requestId: request.requestId })
    await ben.next('room:joined')

    const you = created.state.you
    const attempts = [
      { type: 'admin:remove', memberId: you, blockIp: false },
      { type: 'admin:transfer-host', memberId: you },
      { type: 'admin:update-settings', settings: { maxParticipants: 2 } },
      { type: 'admin:delete-room' },
      { type: 'admin:approve', requestId: request.requestId },
      { type: 'admin:deny', requestId: request.requestId },
    ] as const
    for (const msg of attempts) {
      ben.send(msg)
      const err = await ben.next('room:error')
      expect(err.code, msg.type).toBe('forbidden')
    }

    ana.send({ type: 'admin:remove', memberId: you, blockIp: false })
    expect((await ana.next('room:error')).code).toBe('forbidden')
  })
})

describe('ask to join', () => {
  it('approve: the host sees name, device and IP; the requester joins', async () => {
    const { ana, code } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    ben.send({ type: 'room:join', code })
    const waiting = await ben.next('room:waiting')
    const { request } = await ana.next('join:request')
    expect(request).toMatchObject({ requestId: waiting.requestId, name: 'Ben', ip: '10.0.0.2' })
    expect(request.deviceLabel).toContain('Chrome')
    expect(request.expiresAt - request.createdAt).toBe(120_000)

    ana.send({ type: 'admin:approve', requestId: request.requestId })
    const joined = await ben.next('room:joined')
    expect(joined.state.viewerRole).toBe('member')
    expect((await ana.next('join:request:resolved')).requestId).toBe(request.requestId)
    expect((await ana.next('member:joined')).member.name).toBe('Ben')
  })

  it('pending requests are part of the host state after a refresh', async () => {
    const { ana, code } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    ben.send({ type: 'room:join', code })
    await ana.next('join:request')
    await ana.close()
    const anaAgain = await client('Ana', '10.0.0.1', ana.clientId)
    const { state } = await anaAgain.joinRoom(code)
    expect(state.viewerRole === 'host' && state.joinRequests.map((r) => r.name)).toEqual(['Ben'])
  })

  it('deny, cancel and expiry each end the request', async () => {
    const { ana, code } = await room({ ask: true, config: { joinRequestTtlMs: 300 } })
    const ben = await client('Ben', '10.0.0.2')

    ben.send({ type: 'room:join', code })
    let { request } = await ana.next('join:request')
    ana.send({ type: 'admin:deny', requestId: request.requestId })
    expect((await ben.next('room:denied')).reason).toBe('denied')
    await ana.next('join:request:resolved')

    ben.send({ type: 'room:join', code })
    ;({ request } = await ana.next('join:request'))
    ben.send({ type: 'room:join:cancel' })
    expect((await ana.next('join:request:resolved')).requestId).toBe(request.requestId)
    await ben.expectNone('room:denied')

    ben.send({ type: 'room:join', code })
    await ana.next('join:request')
    expect((await ben.next('room:denied', 2000)).reason).toBe('expired')
    await ana.next('join:request:resolved')

    // A closed socket cancels its request too.
    const cat = await client('Cat', '10.0.0.3')
    cat.send({ type: 'room:join', code })
    ;({ request } = await ana.next('join:request'))
    await cat.close()
    expect((await ana.next('join:request:resolved')).requestId).toBe(request.requestId)
  })

  it('limits join requests to 5 per minute per IP', async () => {
    const { ana, code } = await room({ ask: true })
    for (let i = 0; i < 5; i++) {
      const c = await client(`P${String(i)}`, '10.0.0.9')
      c.send({ type: 'room:join', code })
      await c.next('room:waiting')
      await ana.next('join:request')
    }
    const sixth = await client('P5', '10.0.0.9')
    expect((await sixth.joinExpectError(code)).code).toBe('rate_limited')
    const other = await client('Q', '10.0.0.8')
    other.send({ type: 'room:join', code })
    await other.next('room:waiting')
  })

  it('members coming back skip the request; approval admits other tabs of the same device', async () => {
    const { ana, code } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    const benTab2 = await client('Ben', '10.0.0.2', ben.clientId)
    ben.send({ type: 'room:join', code })
    benTab2.send({ type: 'room:join', code })
    const { request } = await ana.next('join:request')
    await ana.next('join:request')

    ana.send({ type: 'admin:approve', requestId: request.requestId })
    await ben.next('room:joined')
    await benTab2.next('room:joined')

    // Refresh: straight back in.
    await ben.close()
    const benAgain = await client('Ben', '10.0.0.2', ben.clientId)
    await benAgain.joinRoom(code)
  })

  it('switching to "join instantly" lets waiting people in', async () => {
    const { ana, code } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    ben.send({ type: 'room:join', code })
    await ana.next('join:request')
    ana.send({ type: 'admin:update-settings', settings: { joinMode: 'auto' } })
    expect((await ben.next('room:joined')).state.settings.joinMode).toBe('auto')
  })
})

describe('host hand-over', () => {
  const fast = { config: { hostTransferMs: 200 } }

  it('manual transfer: the new host gets IPs and a secret, the old host loses both', async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const { state } = await ben.joinRoom(code)
    // Ben's arrival reached Ana while she was host (with his IP): wait for it before marking.
    await ana.next('member:joined')
    const mark = ana.raw.length

    ana.send({ type: 'admin:transfer-host', memberId: state.you })
    const forBen = await ben.next('host:changed')
    expect(forBen.hostMemberId).toBe(state.you)
    expect(forBen.view.viewerRole).toBe('host')
    if (forBen.view.viewerRole !== 'host') throw new Error('unreachable')
    expect(forBen.view.hostSecret).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/)
    expect(forBen.view.members.map((m) => m.ip)).toEqual(['10.0.0.1', '10.0.0.2'])

    const forAna = await ana.next('host:changed')
    expect(forAna.view.viewerRole).toBe('member')
    expect(framesWithIp(ana.raw.slice(mark))).toEqual([])
    expect((await ana.next('chat:message')).message).toMatchObject({
      system: true,
      text: 'Ana made Ben the host.',
    })

    ana.send({ type: 'admin:delete-room' })
    expect((await ana.next('room:error')).code).toBe('forbidden')
  })

  it('hands over 60 s (here 200 ms) after the host disconnects, to the longest-present member', async () => {
    const { ana, code } = await room(fast)
    const ben = await client('Ben', '10.0.0.2')
    const cat = await client('Cat', '10.0.0.3')
    const benState = (await ben.joinRoom(code)).state
    await cat.joinRoom(code)

    await ana.close()
    await ben.expectNone('host:changed', 100)
    const changed = await ben.next('host:changed', 2000)
    expect(changed.hostMemberId).toBe(benState.you)
    expect((await cat.next('host:changed')).view.viewerRole).toBe('member')
    expect((await cat.next('chat:message')).message.text).toBe(
      'Ana has been away for a minute. Ben is now the host.',
    )

    // Ana comes back as a regular member.
    const anaAgain = await client('Ana', '10.0.0.1', ana.clientId)
    const { state } = await anaAgain.joinRoom(code)
    expect(state.viewerRole).toBe('member')
    expect(state.hostMemberId).toBe(benState.you)
  })

  it('a host who comes back in time stays host', async () => {
    const { ana, code } = await room({ config: { hostTransferMs: 400 } })
    const ben = await client('Ben', '10.0.0.2')
    await ben.joinRoom(code)
    await ana.close()
    await sleep(100)
    const anaAgain = await client('Ana', '10.0.0.1', ana.clientId)
    expect((await anaAgain.joinRoom(code)).state.viewerRole).toBe('host')
    await ben.expectNone('host:changed', 600)
  })

  it('an explicit leave hands over at once', async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const { state } = await ben.joinRoom(code)
    ana.send({ type: 'room:leave' })
    expect((await ben.next('host:changed', 500)).hostMemberId).toBe(state.you)
    expect((await ben.next('chat:message')).message.text).toBe('Ana left. Ben is now the host.')
  })

  it('with nobody online, the next member back becomes host', async () => {
    const { ana, code } = await room(fast)
    const ben = await client('Ben', '10.0.0.2')
    const { state } = await ben.joinRoom(code)
    await ben.close()
    await ana.close()
    await sleep(400)

    const benAgain = await client('Ben', '10.0.0.2', ben.clientId)
    const joined = await benAgain.joinRoom(code)
    expect(joined.state.viewerRole).toBe('host')
    expect(joined.state.hostMemberId).toBe(state.you)
    expect(joined.hostSecret).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/)
  })
})

describe('settings and delete', () => {
  it('broadcasts settings; lowering the limit removes nobody but stops new joins', async () => {
    const { ana, code } = await room()
    const ben = await client('Ben', '10.0.0.2')
    const cat = await client('Cat', '10.0.0.3')
    await joinAll(code, ben, cat)
    ana.send({ type: 'admin:update-settings', settings: { maxParticipants: 2 } })
    expect((await ben.next('room:settings')).settings.maxParticipants).toBe(2)
    await cat.expectNone('removed')
    const dee = await client('Dee', '10.0.0.4')
    expect((await dee.joinExpectError(code)).code).toBe('full')
  })

  it('rejects invalid settings', async () => {
    const { ana } = await room()
    ana.send({ type: 'admin:update-settings', settings: { maxParticipants: 50 } })
    expect((await ana.next('room:error')).code).toBe('invalid_message')
  })

  it('delete room: everyone (and anyone waiting) is told, and the code stops working', async () => {
    const { ana, code } = await room({ ask: true })
    const ben = await client('Ben', '10.0.0.2')
    ben.send({ type: 'room:join', code })
    await ana.next('join:request')

    ana.send({ type: 'admin:delete-room' })
    expect((await ana.next('room:ended')).code).toBe(code)
    expect((await ben.next('room:ended')).code).toBe(code)
    expect(server?.app.rooms.getRoom(code)).toBeUndefined()
    const cat = await client('Cat', '10.0.0.3')
    expect((await cat.joinExpectError(code)).code).toBe('not_found')
  })
})

describe('IP privacy', () => {
  it('no non-host ever receives an IP, through requests, transfers and hand-overs', async () => {
    const { ana, code } = await room({ ask: true, config: { hostTransferMs: 200 } })
    const ben = await client('Ben', '10.0.0.2')
    const cat = await client('Cat', '10.0.0.3')
    const dee = await client('Dee', '10.0.0.4')

    let benId = ''
    for (const p of [ben, cat]) {
      p.send({ type: 'room:join', code })
      const { request } = await ana.next('join:request')
      ana.send({ type: 'admin:approve', requestId: request.requestId })
      const joined = await p.next('room:joined')
      if (p === ben) benId = joined.state.you
    }
    // Dee waits while the rest plays out; renames and settings changes go to everyone.
    dee.send({ type: 'room:join', code })
    await ana.next('join:request')
    ben.send({ type: 'me:rename', name: 'Benjamin' })
    ana.send({ type: 'admin:update-settings', settings: { maxParticipants: 8 } })
    await cat.next('room:settings')
    await ana.next('room:settings')
    await ana.next('member:updated')

    // Ana hands the role to Ben; then Ben drops and it passes back to Ana (longest present).
    const anaMark = ana.raw.length
    ana.send({ type: 'admin:transfer-host', memberId: benId })
    const forBen = await ben.next('host:changed')
    expect(forBen.view.viewerRole === 'host' && forBen.view.joinRequests).toHaveLength(1)
    await ana.next('host:changed')
    await ben.close()
    const back = await ana.next('host:changed', 2000)
    expect(back.view.viewerRole).toBe('host')

    // Cat was never host and Dee only waited: not one frame with an IP.
    expect(cat.raw.length).toBeGreaterThan(5)
    expect(framesWithIp(cat.raw)).toEqual([])
    expect(framesWithIp(dee.raw)).toEqual([])
    // Ana: none while she wasn't host, IPs again once she is.
    const backAt = ana.raw.findLastIndex((f) => f.includes('"host:changed"'))
    expect(framesWithIp(ana.raw.slice(anaMark, backAt))).toEqual([])
    expect(framesWithIp([ana.raw[backAt] ?? ''])).toHaveLength(1)
  })
})
describe('config', () => {
  it('defaults match the spec', () => {
    const c = loadConfig({})
    expect(c.hostTransferMs).toBe(60_000)
    expect(c.joinRequestTtlMs).toBe(120_000)
    expect(c.rateLimits.joinRequests).toEqual({ limit: 5, windowMs: 60_000 })
  })
})
