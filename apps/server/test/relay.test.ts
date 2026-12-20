import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { FILE_LIMITS, type ChatFile } from '@codehop/shared'
import type { LogFields, Logger } from '../src/log'
import { createRelayServer, type RelayServer, type RelayTransfers } from '../src/relay/relayServer'
import { ORIGIN, sleep, startServer, TestClient, testId, type TestServer } from './helpers'

const MAX_FRAME = FILE_LIMITS.relayMaxFrameBytes

/** A /relay socket that records every frame it receives. */
interface Peer {
  ws: WebSocket
  frames: Buffer[]
  closed: Promise<number>
  bytes(): number
}

function openPeer(url: string, origin: string = ORIGIN): Promise<Peer> {
  const ws = new WebSocket(url, { headers: { Origin: origin } })
  const frames: Buffer[] = []
  ws.on('message', (data: Buffer) => {
    frames.push(data)
  })
  const closed = new Promise<number>((resolve) => {
    ws.on('close', (code) => {
      resolve(code)
    })
  })
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      resolve({ ws, frames, closed, bytes: () => frames.reduce((n, f) => n + f.length, 0) })
    })
    ws.once('error', reject)
    ws.once('unexpected-response', (_req, res) => {
      reject(new Error(`Upgrade rejected: ${String(res.statusCode)}`))
    })
  })
}

async function until(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await sleep(10)
  }
}

/** Stands in for FileTransferService: issues tickets and records what the relay reports. */
function fakeTransfers() {
  const tickets = new Map<
    string,
    { transferId: string; side: 'holder' | 'requester'; size: number; ip: string; expired: boolean }
  >()
  const started: string[] = []
  const ended: string[] = []
  const transfers: RelayTransfers = {
    takeTicket(ticket) {
      const entry = tickets.get(ticket)
      if (!entry) return undefined
      tickets.delete(ticket)
      if (entry.expired) return undefined
      return { transferId: entry.transferId, side: entry.side, size: entry.size, ip: entry.ip }
    },
    relayStarted(id) {
      started.push(id)
    },
    relayEnded(id) {
      ended.push(id)
    },
  }
  function issue(
    opts: { size?: number; holderIp?: string; requesterIp?: string; expired?: boolean } = {},
  ) {
    const transferId = testId()
    const make = (side: 'holder' | 'requester', ip: string) => {
      const ticket = randomBytes(24).toString('base64url')
      tickets.set(ticket, {
        transferId,
        side,
        size: opts.size ?? 1_000_000,
        ip,
        expired: opts.expired ?? false,
      })
      return ticket
    }
    return {
      transferId,
      holder: make('holder', opts.holderIp ?? '10.0.0.1'),
      requester: make('requester', opts.requesterIp ?? '10.0.0.2'),
    }
  }
  return { transfers, started, ended, issue }
}

interface Harness {
  relay: RelayServer
  fake: ReturnType<typeof fakeTransfers>
  events: { name: string; fields: LogFields | undefined }[]
  url(ticket?: string): string
  /** Opens both sides of a freshly issued transfer (holder first). */
  pair(opts?: Parameters<ReturnType<typeof fakeTransfers>['issue']>[0]): Promise<{
    transferId: string
    holder: Peer
    requester: Peer
  }>
}

let httpServer: Server | undefined
let relayServer: RelayServer | undefined
let app: TestServer | undefined
const peers: WebSocket[] = []
const controls: TestClient[] = []

afterEach(async () => {
  for (const ws of peers.splice(0)) ws.terminate()
  await Promise.all(controls.splice(0).map((c) => c.close()))
  relayServer?.close()
  relayServer = undefined
  if (httpServer) {
    const s = httpServer
    httpServer = undefined
    await new Promise<void>((resolve) => {
      s.close(() => {
        resolve()
      })
      s.closeAllConnections()
    })
  }
  await app?.close()
  app = undefined
})

async function harness(
  limits?: Parameters<typeof createRelayServer>[0]['limits'],
): Promise<Harness> {
  const fake = fakeTransfers()
  const events: Harness['events'] = []
  const logger: Logger = {
    event: (name, fields) => {
      events.push({ name, fields })
    },
  }
  const relay = createRelayServer({ transfers: fake.transfers, logger, limits })
  relayServer = relay
  const server = createServer()
  httpServer = server
  server.on('upgrade', (req, socket, head) => {
    relay.wss.handleUpgrade(req, socket, head, (ws) => {
      relay.wss.emit('connection', ws, req)
    })
  })
  const port = await new Promise<number>((resolve) => {
    server.listen(0, () => {
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : 0)
    })
  })
  const url = (ticket?: string) =>
    `ws://127.0.0.1:${String(port)}/relay${ticket === undefined ? '' : `?ticket=${ticket}`}`
  const open = async (ticket?: string) => {
    const p = await openPeer(url(ticket))
    peers.push(p.ws)
    return p
  }
  return {
    relay,
    fake,
    events,
    url,
    async pair(opts) {
      const t = fake.issue(opts)
      const holder = await open(t.holder)
      const requester = await open(t.requester)
      return { transferId: t.transferId, holder, requester }
    },
  }
}

async function peer(url: string): Promise<Peer> {
  const p = await openPeer(url)
  peers.push(p.ws)
  return p
}

describe('relay server', () => {
  it('pipes binary frames from holder to requester unchanged', async () => {
    const h = await harness()
    const { transferId, holder, requester } = await h.pair()
    const sent = [randomBytes(10), randomBytes(MAX_FRAME), randomBytes(1)]
    for (const f of sent) holder.ws.send(f)

    await until(() => requester.frames.length === 3)
    expect(requester.frames).toEqual(sent)
    expect(holder.frames).toEqual([])
    expect(h.fake.started).toEqual([transferId])
    expect(h.fake.ended).toEqual([])
  })

  it('waits for both sides before forwarding', async () => {
    const h = await harness()
    const t = h.fake.issue()
    const holder = await peer(h.url(t.holder))
    const sent = [randomBytes(100), randomBytes(200)]
    for (const f of sent) holder.ws.send(f)
    await sleep(100)
    expect(h.fake.started).toEqual([])

    const requester = await peer(h.url(t.requester))
    await until(() => requester.frames.length === 2)
    expect(requester.frames).toEqual(sent)
    expect(h.fake.started).toEqual([t.transferId])
  })

  it('also pairs when the requester connects first', async () => {
    const h = await harness()
    const t = h.fake.issue()
    const requester = await peer(h.url(t.requester))
    const holder = await peer(h.url(t.holder))
    const frame = randomBytes(500)
    holder.ws.send(frame)
    await until(() => requester.frames.length === 1)
    expect(requester.frames).toEqual([frame])
  })

  it('refuses a missing, used or expired ticket', async () => {
    const h = await harness()
    expect(await (await peer(h.url())).closed).toBe(1008)
    expect(await (await peer(h.url('not-a-ticket'))).closed).toBe(1008)

    const t = h.fake.issue()
    await peer(h.url(t.holder))
    expect(await (await peer(h.url(t.holder))).closed).toBe(1008)

    const old = h.fake.issue({ expired: true })
    expect(await (await peer(h.url(old.holder))).closed).toBe(1008)
    expect(h.fake.started).toEqual([])
  })

  it('closes the pair when more than size + 5 % + one frame arrives', async () => {
    const size = 100_000
    const h = await harness()
    const { transferId, holder, requester } = await h.pair({ size })
    // Allowed: 105 000 + 65 536 = 170 536 bytes. Two full frames fit, the third does not.
    for (let i = 0; i < 3; i++) holder.ws.send(randomBytes(MAX_FRAME))

    expect(await holder.closed).toBe(1008)
    expect(await requester.closed).toBe(1008)
    expect(requester.bytes()).toBeLessThanOrEqual(size * 1.05 + MAX_FRAME)
    expect(h.fake.ended).toEqual([transferId])
  })

  it('refuses frames over 64 KB', async () => {
    const h = await harness()
    const { transferId, holder, requester } = await h.pair()
    holder.ws.send(randomBytes(MAX_FRAME + 1))

    expect(await holder.closed).toBe(1009)
    await requester.closed
    expect(requester.frames).toEqual([])
    expect(h.fake.ended).toEqual([transferId])
  })

  it('closes the pair on a text frame or a frame from the requester', async () => {
    const h = await harness()
    const a = await h.pair()
    a.holder.ws.send('hello')
    expect(await a.holder.closed).toBe(1008)
    expect(await a.requester.closed).toBe(1008)

    const b = await h.pair()
    b.requester.ws.send(randomBytes(10))
    expect(await b.holder.closed).toBe(1008)
    expect(await b.requester.closed).toBe(1008)
    expect(h.fake.ended).toEqual([a.transferId, b.transferId])
  })

  it('closes the other side when one side leaves, reporting the end once', async () => {
    const h = await harness()
    const { transferId, holder, requester } = await h.pair()
    const last = randomBytes(1000)
    holder.ws.send(last)
    holder.ws.close(1000)

    expect(await requester.closed).toBe(1000)
    expect(requester.frames).toEqual([last])
    await sleep(50)
    expect(h.fake.started).toEqual([transferId])
    expect(h.fake.ended).toEqual([transferId])
  })

  it('closes after 30 s idle', async () => {
    const h = await harness({ idleMs: 150 })
    const { transferId, holder, requester } = await h.pair()
    // Traffic keeps it open past one idle period.
    for (let i = 0; i < 4; i++) {
      await sleep(50)
      holder.ws.send(randomBytes(10))
    }
    await until(() => requester.frames.length === 4)

    expect(await holder.closed).toBe(1008)
    expect(await requester.closed).toBe(1008)
    expect(h.fake.ended).toEqual([transferId])

    // A side whose partner never comes is closed too.
    const t = h.fake.issue()
    const alone = await peer(h.url(t.holder))
    expect(await alone.closed).toBe(1008)
    expect(h.fake.ended).toEqual([transferId])
  })

  it('closes the pair on a zero-length frame, which would only keep it alive', async () => {
    const h = await harness()
    const { transferId, holder, requester } = await h.pair()
    holder.ws.send(Buffer.alloc(0))

    expect(await holder.closed).toBe(1008)
    expect(await requester.closed).toBe(1008)
    expect(requester.frames).toEqual([])
    expect(h.fake.ended).toEqual([transferId])
  })

  it('closes at the maximum lifetime even while traffic keeps it from being idle', async () => {
    expect(FILE_LIMITS.relayMaxMs).toBe(10 * 60_000)
    const h = await harness({ idleMs: 5000, maxRelayMs: 250 })
    const { transferId, holder, requester } = await h.pair()
    const keepAlive = setInterval(() => {
      if (holder.ws.readyState === WebSocket.OPEN) holder.ws.send(randomBytes(10))
    }, 30)
    try {
      expect(await holder.closed).toBe(1008)
      expect(await requester.closed).toBe(1008)
    } finally {
      clearInterval(keepAlive)
    }
    expect(requester.frames.length).toBeGreaterThan(2)
    expect(h.fake.ended).toEqual([transferId])
  })

  it('a relay that is still waiting for its other side also stops at the maximum lifetime', async () => {
    const h = await harness({ idleMs: 5000, maxRelayMs: 150 })
    const t = h.fake.issue()
    const alone = await peer(h.url(t.holder))
    expect(await alone.closed).toBe(1008)
  })

  it('closeTransfer closes both sides of that transfer only', async () => {
    const h = await harness()
    const a = await h.pair()
    const b = await h.pair()
    h.relay.closeTransfer(a.transferId)

    expect(await a.holder.closed).toBe(1001)
    expect(await a.requester.closed).toBe(1001)
    expect(h.fake.ended).toEqual([a.transferId])
    // The other transfer is untouched, and closing a transfer with no relay does nothing.
    h.relay.closeTransfer(a.transferId)
    h.relay.closeTransfer('no-such-transfer')
    const frame = randomBytes(20)
    b.holder.ws.send(frame)
    await until(() => b.requester.frames.length === 1)
    expect(b.requester.frames).toEqual([frame])
  })

  it('at most 20 relays server-wide and 4 per IP', async () => {
    expect(FILE_LIMITS.relayMaxServer).toBe(20)
    expect(FILE_LIMITS.relayMaxPerIp).toBe(4)
    const h = await harness({ maxServer: 3, maxPerIp: 2 })

    const a = h.fake.issue({ holderIp: '1.1.1.1', requesterIp: '2.2.2.2' })
    const b = h.fake.issue({ holderIp: '1.1.1.1', requesterIp: '2.2.2.2' })
    const aHolder = await peer(h.url(a.holder))
    await peer(h.url(b.holder))
    // A third relay from 1.1.1.1 is one too many for that ip.
    const c = h.fake.issue({ holderIp: '1.1.1.1', requesterIp: '3.3.3.3' })
    expect(await (await peer(h.url(c.holder))).closed).toBe(1013)
    // The second side of a relay this ip is already in is fine.
    const aRequester = await peer(h.url(a.requester))

    const d = h.fake.issue({ holderIp: '4.4.4.4', requesterIp: '5.5.5.5' })
    await peer(h.url(d.holder))
    // Three relays are running: a fourth is refused whatever its ip.
    const e = h.fake.issue({ holderIp: '6.6.6.6', requesterIp: '7.7.7.7' })
    expect(await (await peer(h.url(e.holder))).closed).toBe(1013)

    // One ends: there is room again.
    aHolder.ws.close()
    await aRequester.closed
    const f = h.fake.issue({ holderIp: '1.1.1.1', requesterIp: '8.8.8.8' })
    const fHolder = await peer(h.url(f.holder))
    await sleep(50)
    expect(fHolder.ws.readyState).toBe(WebSocket.OPEN)
  })

  it('logs no names or sizes', async () => {
    const h = await harness()
    const size = 4321
    const t = h.fake.issue({ size, holderIp: '9.9.9.9', requesterIp: '9.9.9.8' })
    const holder = await peer(h.url(t.holder))
    const requester = await peer(h.url(t.requester))
    holder.ws.send(randomBytes(size))
    await until(() => requester.frames.length === 1)
    holder.ws.close()
    await requester.closed
    await until(() => h.events.length === 2)

    expect(h.events.map((e) => e.name)).toEqual(['relay.started', 'relay.ended'])
    for (const e of h.events) {
      for (const value of Object.values(e.fields ?? {})) expect(typeof value).toBe('number')
    }
    const logged = JSON.stringify(h.events)
    for (const secret of [
      t.transferId,
      t.holder,
      t.requester,
      '9.9.9.9',
      '9.9.9.8',
      String(size),
    ]) {
      expect(logged).not.toContain(secret)
    }
  })

  it('pauses the holder while the requester is behind, and resumes it', async () => {
    const size = 24 * 1024 * 1024
    const h = await harness()
    const t = h.fake.issue({ size })
    const requester = await peer(h.url(t.requester))
    requester.ws.pause()
    const holder = await peer(h.url(t.holder))

    const total = 16 * 1024 * 1024
    const frame = randomBytes(MAX_FRAME)
    for (let sent = 0; sent < total; sent += MAX_FRAME) holder.ws.send(frame)

    const holderPaused = () => [...h.relay.wss.clients].some((ws) => ws.isPaused)
    await until(holderPaused, 5000)

    requester.ws.resume()
    await until(() => requester.bytes() === total, 10_000)
    expect(holderPaused()).toBe(false)
  }, 20_000)
})

describe('relay through the app', () => {
  const SHA = 'a'.repeat(64)
  const file = (size: number): ChatFile => ({
    name: 'notes.txt',
    size,
    type: 'text/plain',
    sha256: SHA,
  })

  async function control(name: string): Promise<TestClient> {
    if (!app) throw new Error('no server')
    const c = await TestClient.ready(app.wsUrl, name, {}, randomUUID())
    controls.push(c)
    return c
  }

  it('/relay needs an allowed origin', async () => {
    app = await startServer()
    const url = app.wsUrl.replace('/control', '/relay')
    await expect(openPeer(url, 'http://evil.example')).rejects.toThrow('403')
  })

  it('pipes a transfer with tickets from the control socket, each ticket once', async () => {
    app = await startServer()
    const ana = await control('Ana')
    const { state } = await ana.createRoom()
    const ben = await control('Ben')
    await ben.joinRoom(state.code)

    const messageId = testId()
    ana.send({ type: 'chat:send-file', id: messageId, file: file(1000) })
    await ben.next('chat:message')
    const transferId = testId()
    ben.send({ type: 'file:request', messageId, transferId })
    await ana.next('file:request')
    ben.send({ type: 'file:relay', transferId })
    const forAna = await ana.next('file:relay-ticket')
    const forBen = await ben.next('file:relay-ticket')

    const base = app.wsUrl.replace('/control', '/relay')
    const holder = await peer(`${base}?ticket=${forAna.ticket}`)
    const requester = await peer(`${base}?ticket=${forBen.ticket}`)
    const bytes = randomBytes(1000)
    holder.ws.send(bytes)
    await until(() => requester.frames.length === 1)
    expect(requester.frames).toEqual([bytes])

    expect(await (await peer(`${base}?ticket=${forAna.ticket}`)).closed).toBe(1008)
  })

  /** Ana shares a file, Ben asks for it, and their relay is running. */
  async function relaying() {
    app = await startServer()
    const ana = await control('Ana')
    const { state } = await ana.createRoom()
    const ben = await control('Ben')
    await ben.joinRoom(state.code)

    const messageId = testId()
    ana.send({ type: 'chat:send-file', id: messageId, file: file(1000) })
    await ben.next('chat:message')
    const transferId = testId()
    ben.send({ type: 'file:request', messageId, transferId })
    await ana.next('file:request')
    ben.send({ type: 'file:relay', transferId })
    const forAna = await ana.next('file:relay-ticket')
    const forBen = await ben.next('file:relay-ticket')
    const base = app.wsUrl.replace('/control', '/relay')
    const holder = await peer(`${base}?ticket=${forAna.ticket}`)
    const requester = await peer(`${base}?ticket=${forBen.ticket}`)
    // Both sides are in: prove the relay is running.
    holder.ws.send(randomBytes(10))
    await until(() => requester.frames.length === 1)
    return { ana, ben, transferId, holder, requester }
  }

  it('cancelling the transfer closes its relay', async () => {
    const { ben, transferId, holder, requester } = await relaying()
    ben.send({ type: 'file:cancel', transferId, reason: 'cancelled' })
    expect(await holder.closed).toBe(1001)
    expect(await requester.closed).toBe(1001)
  })

  it('finishing the transfer closes its relay', async () => {
    const { ben, transferId, holder, requester } = await relaying()
    ben.send({ type: 'file:done', transferId })
    expect(await holder.closed).toBe(1001)
    expect(await requester.closed).toBe(1001)
  })

  it('the requester leaving the room closes the relay', async () => {
    const { ben, holder, requester } = await relaying()
    await ben.close()
    expect(await holder.closed).toBe(1001)
    expect(await requester.closed).toBe(1001)
  })

  it('the room ending closes the relay', async () => {
    const { ana, holder, requester } = await relaying()
    ana.send({ type: 'admin:delete-room' })
    expect(await holder.closed).toBe(1001)
    expect(await requester.closed).toBe(1001)
  })
})
