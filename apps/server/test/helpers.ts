import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import {
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
  type ServerMessageOf,
  type ServerMessageType,
} from '@codeshare/shared'
import { createApp, type App } from '../src/app'
import { loadConfig, type ServerConfig } from '../src/config'

export const ORIGIN = 'http://localhost:5173'

export interface TestServer {
  app: App
  httpUrl: string
  wsUrl: string
  close(): Promise<void>
}

/** Starts a server on a free port, or on `overrides.port` (to restart on the same one). */
export async function startServer(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  const base = loadConfig({ LOG_LEVEL: 'silent', ALLOWED_ORIGINS: ORIGIN })
  const config: ServerConfig = { ...base, ...overrides }
  const app = createApp(config)
  const port = await app.listen(overrides.port ?? 0)
  return {
    app,
    httpUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/control`,
    close: () => app.close(),
  }
}

export interface ConnectOptions {
  origin?: string | null
  /** Simulated client IP via X-Forwarded-For (needs trustProxyHops ≥ 1). */
  ip?: string
  userAgent?: string
}

/** A /control client that records every frame and lets tests await specific message types. */
export class TestClient {
  readonly clientId: string
  /** Every raw frame received, for leak assertions. */
  readonly raw: string[] = []
  private readonly inbox: ServerMessage[] = []
  private waiters: { type: string; resolve: (m: ServerMessage) => void }[] = []
  closeCode: number | undefined
  readonly closed: Promise<number>

  private constructor(
    private readonly ws: WebSocket,
    clientId: string,
  ) {
    this.clientId = clientId
    ws.on('message', (data) => {
      const text = (
        Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
      ).toString('utf8')
      this.raw.push(text)
      const parsed = parseServerMessage(text)
      if (!parsed.ok) throw new Error(`Server sent an invalid message: ${parsed.error}`)
      const msg = parsed.value
      const i = this.waiters.findIndex((w) => w.type === msg.type)
      if (i >= 0) {
        const [w] = this.waiters.splice(i, 1)
        w?.resolve(msg)
      } else {
        this.inbox.push(msg)
      }
    })
    this.closed = new Promise((resolve) => {
      ws.on('close', (code) => {
        this.closeCode = code
        resolve(code)
      })
    })
  }

  static connect(
    url: string,
    opts: ConnectOptions = {},
    clientId: string = randomUUID(),
  ): Promise<TestClient> {
    const headers: Record<string, string> = {}
    if (opts.origin !== null) headers.Origin = opts.origin ?? ORIGIN
    if (opts.ip !== undefined) headers['X-Forwarded-For'] = opts.ip
    headers['User-Agent'] =
      opts.userAgent ??
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
    const ws = new WebSocket(url, { headers })
    return new Promise((resolve, reject) => {
      ws.once('open', () => {
        resolve(new TestClient(ws, clientId))
      })
      ws.once('error', reject)
      ws.once('unexpected-response', (_req, res) => {
        reject(new Error(`Upgrade rejected: ${String(res.statusCode)}`))
      })
    })
  }

  /** Connects and completes the hello handshake. */
  static async ready(
    url: string,
    name: string,
    opts: ConnectOptions = {},
    clientId?: string,
  ): Promise<TestClient> {
    const c = await TestClient.connect(url, opts, clientId)
    c.send({ type: 'hello', clientId: c.clientId, name })
    await c.next('welcome')
    return c
  }

  send(msg: ClientMessage | string): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }

  next<T extends ServerMessageType>(type: T, timeoutMs = 2000): Promise<ServerMessageOf<T>> {
    const i = this.inbox.findIndex((m) => m.type === type)
    if (i >= 0) {
      const [m] = this.inbox.splice(i, 1)
      return Promise.resolve(m as ServerMessageOf<T>)
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        type,
        resolve: (m: ServerMessage) => {
          clearTimeout(timer)
          resolve(m as ServerMessageOf<T>)
        },
      }
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter)
        reject(new Error(`Timed out waiting for ${type}`))
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  /** Asserts no message of `type` arrives within `ms`. */
  async expectNone(type: ServerMessageType, ms = 150): Promise<void> {
    try {
      const m = await this.next(type, ms)
      throw new Error(`Unexpected ${type}: ${JSON.stringify(m)}`)
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Timed out')) return
      throw err
    }
  }

  async createRoom(
    settings?: Extract<ClientMessage, { type: 'room:create' }>['settings'],
  ): Promise<ServerMessageOf<'room:joined'>> {
    this.send({ type: 'room:create', ...(settings ? { settings } : {}) })
    return this.next('room:joined')
  }

  async joinRoom(code: string): Promise<ServerMessageOf<'room:joined'>> {
    this.send({ type: 'room:join', code })
    return this.next('room:joined')
  }

  async joinExpectError(code: string): Promise<ServerMessageOf<'room:error'>> {
    this.send({ type: 'room:join', code })
    return this.next('room:error')
  }

  close(): Promise<number> {
    this.ws.close()
    return this.closed
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

let idSeq = 0
/** A valid, unique ULID-shaped id for tabs and messages. */
export function testId(): string {
  let n = idSeq++
  let tail = ''
  for (let i = 0; i < 8; i++) {
    tail = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.charAt(n % 32) + tail
    n = Math.floor(n / 32)
  }
  return `01JF9ZK3Q4M5N6P7R8${tail}`
}
