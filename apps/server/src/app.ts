import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { PATHS } from '@codeshare/shared'
import { normalizeOrigin, type ServerConfig } from './config'
import { createCollabServer, type CollabServer } from './collab/collabServer'
import { createControlServer } from './control/controlServer'
import { createLogger, type Logger } from './log'
import { RoomManager } from './rooms/RoomManager'
import { TabService } from './rooms/tabs'

export interface App {
  server: Server
  rooms: RoomManager
  collab: CollabServer
  bootId: string
  logger: Logger
  /** Starts listening; resolves with the bound port. */
  listen(port?: number): Promise<number>
  close(): Promise<void>
}

export function createApp(config: ServerConfig): App {
  const bootId = randomUUID()
  const startedAt = Date.now()
  const logger = createLogger(config.logLevel)
  const allowed = new Set(config.allowedOrigins)
  const isAllowedOrigin = (origin: string | undefined): origin is string =>
    origin !== undefined && allowed.has(normalizeOrigin(origin))

  const rooms = new RoomManager({
    maxRooms: config.maxRooms,
    roomIdleTtlMs: config.roomIdleTtlMs,
    hostTransferDelayMs: config.hostTransferMs,
    joinRequestTtlMs: config.joinRequestTtlMs,
    joinRequestLimit: config.rateLimits.joinRequests,
    logger,
  })
  const collab = createCollabServer({ config, rooms, logger })
  const tabs = new TabService(rooms, collab, logger, { lockReleaseMs: config.lockReleaseMs })
  const control = createControlServer({ config, rooms, tabs, logger, bootId, startedAt })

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
      const body = JSON.stringify({
        ok: true,
        bootId,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      })
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(req.method === 'HEAD' ? undefined : body)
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
    rejectUpgrade(socket, 404, 'Not Found')
  })

  return {
    server,
    rooms,
    collab,
    bootId,
    logger,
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
