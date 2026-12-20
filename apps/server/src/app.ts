import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { PATHS } from '@codehop/shared'
import { ContentBudget } from './budget'
import { normalizeOrigin, type ServerConfig } from './config'
import { createCollabServer, type CollabServer } from './collab/collabServer'
import { createControlServer } from './control/controlServer'
import { describeClientIp } from './ip'
import { createLogger, type Logger } from './log'
import { createRelayServer } from './relay/relayServer'
import { RoomManager } from './rooms/RoomManager'
import { TabService } from './rooms/tabs'

/** Test-only (ENABLE_TEST_RESET=1): wipes all state, as if the process had restarted. */
export const TEST_RESTART_PATH = '/__test/restart'
export const IP_DEBUG_PATH = '/debug/ip'

export interface App {
  server: Server
  rooms: RoomManager
  collab: CollabServer
  budget: ContentBudget
  /** Changes on every (simulated) restart. */
  readonly bootId: string
  logger: Logger
  /** Starts listening; resolves with the bound port. */
  listen(port?: number): Promise<number>
  /** Forgets every room and drops every socket, with a new bootId (test-only restart). */
  simulateRestart(): void
  close(): Promise<void>
}

export function createApp(config: ServerConfig): App {
  let bootId = randomUUID()
  let startedAt = Date.now()
  const uptimeMs = () => Date.now() - startedAt
  const logger = createLogger(config.logLevel)
  const allowed = new Set(config.allowedOrigins)
  const isAllowedOrigin = (origin: string | undefined): origin is string =>
    origin !== undefined && allowed.has(normalizeOrigin(origin))
  if (config.hostSecretKeyEphemeral) logger.event('config.ephemeral_host_key', {})

  const budget = new ContentBudget(config.contentBudgetBytes)
  const rooms = new RoomManager({
    maxRooms: config.maxRooms,
    roomIdleTtlMs: config.roomIdleTtlMs,
    hostTransferDelayMs: config.hostTransferMs,
    joinRequestTtlMs: config.joinRequestTtlMs,
    joinRequestLimit: config.rateLimits.joinRequests,
    hostSecretKey: config.hostSecretKey,
    restoreWindowMs: config.restoreWindowMs,
    uptimeMs,
    logger,
  })
  const collab = createCollabServer({ config, rooms, budget, logger })
  const tabs = new TabService(rooms, collab, budget, logger, {
    lockReleaseMs: config.lockReleaseMs,
  })
  const control = createControlServer({
    config,
    rooms,
    tabs,
    budget,
    logger,
    bootId: () => bootId,
    uptimeMs,
  })
  const relay = createRelayServer({ transfers: control.transfers, logger })
  // When the server ends or forgets a transfer, its relay stops with it.
  control.transfers.events.transferEnded.add((transferId) => {
    relay.closeTransfer(transferId)
  })

  function simulateRestart(): void {
    control.disconnectAll()
    collab.disconnectAll()
    rooms.dispose()
    // Connections that closed after the rooms were gone never ended their transfers.
    control.transfers.reset()
    relay.closeAll()
    budget.reset()
    bootId = randomUUID()
    startedAt = Date.now()
    logger.event('server.test_restart', {})
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin
    if (isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
      res.setHeader('Access-Control-Max-Age', '600')
    }
    res.setHeader('Vary', 'Origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')

    const path = pathOf(req)
    if (req.method === 'OPTIONS') {
      res.writeHead(isAllowedOrigin(origin) ? 204 : 403).end()
      return
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && path === PATHS.health) {
      const body = JSON.stringify({ ok: true, bootId, uptimeSec: Math.floor(uptimeMs() / 1000) })
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(req.method === 'HEAD' ? undefined : body)
      return
    }
    if (config.enableTestReset && req.method === 'POST' && path === TEST_RESTART_PATH) {
      simulateRestart()
      res.writeHead(204).end()
      return
    }
    if (config.enableIpDebug && req.method === 'GET' && path === IP_DEBUG_PATH) {
      const body = JSON.stringify(describeClientIp(req, config.trustProxyHops), null, 2)
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(body)
      return
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
  })

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!isAllowedOrigin(req.headers.origin)) {
      logger.event('upgrade.rejected', { reason: 'origin' })
      rejectUpgrade(socket, 403, 'Forbidden')
      return
    }
    const path = pathOf(req)
    if (path === PATHS.control) {
      control.wss.handleUpgrade(req, socket, head, (ws) => {
        control.wss.emit('connection', ws, req)
      })
      return
    }
    if (path === PATHS.collab) {
      collab.wss.handleUpgrade(req, socket, head, (ws) => {
        collab.wss.emit('connection', ws, req)
      })
      return
    }
    if (path === PATHS.relay) {
      relay.wss.handleUpgrade(req, socket, head, (ws) => {
        relay.wss.emit('connection', ws, req)
      })
      return
    }
    rejectUpgrade(socket, 404, 'Not Found')
  })

  return {
    server,
    rooms,
    collab,
    budget,
    get bootId() {
      return bootId
    },
    logger,
    simulateRestart,
    listen(port = config.port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, () => {
          server.off('error', reject)
          const address = server.address()
          resolve(typeof address === 'object' && address ? address.port : port)
        })
      })
    },
    async close() {
      relay.close()
      control.close()
      rooms.dispose()
      await collab.close()
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
        server.closeAllConnections()
      })
    },
  }
}

function pathOf(req: IncomingMessage): string {
  try {
    return new URL(req.url ?? '/', 'http://localhost').pathname
  } catch {
    return '/'
  }
}

function rejectUpgrade(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}
