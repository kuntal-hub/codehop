import type { IncomingMessage } from 'node:http'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { parseClientMessage, type ClientMessage, type ServerMessage } from '@codeshare/shared'
import type { ServerConfig } from '../config'
import { deviceLabelFromUserAgent } from '../deviceLabel'
import { getClientIp } from '../ip'
import type { Logger } from '../log'
import { RateLimiter } from '../rateLimit'
import type { Result, RoomManager } from '../rooms/RoomManager'
import { ChatService } from '../rooms/chat'
import type { TabService } from '../rooms/tabs'
import type { Connection } from '../rooms/types'

/** WebSocket close code for policy violations (RFC 6455). */
const CLOSE_POLICY = 1008

export interface ControlServerDeps {
  config: ServerConfig
  rooms: RoomManager
  tabs: TabService
  logger: Logger
  bootId: string
  startedAt: number
}

export interface ControlServer {
  wss: WebSocketServer
  close(): void
}

export function createControlServer(deps: ControlServerDeps): ControlServer {
  const { config, rooms, tabs, logger } = deps
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxPayloadBytes })
  const chat = new ChatService(rooms, logger)

  // Per-IP limiters (§5) shared by all sockets.
  const createLimiter = new RateLimiter(config.rateLimits.roomCreates)
  const failedJoinLimiter = new RateLimiter(config.rateLimits.failedJoins)

  let nextId = 1
  const sockets = new Map<WebSocket, { alive: boolean }>()

  const pingTimer = setInterval(() => {
    for (const [ws, state] of sockets) {
      if (!state.alive) {
        ws.terminate()
        continue
      }
      state.alive = false
      ws.ping()
    }
    createLimiter.sweep()
    failedJoinLimiter.sweep()
    rooms.sweep()
  }, config.pingIntervalMs)
  pingTimer.unref()

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const ip = getClientIp(req, config.trustProxyHops)
    const conn: Connection = {
      id: nextId++,
      ip,
      deviceLabel: deviceLabelFromUserAgent(req.headers['user-agent']),
      clientId: undefined,
      name: undefined,
      roomCode: undefined,
      pendingRequest: undefined,
      send(msg: ServerMessage) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
      },
      close(code: number, reason: string) {
        ws.close(code, reason)
      },
    }
    const state = { alive: true }
    sockets.set(ws, state)
    // Per-socket limiters (§13), keyed by a constant since each socket has its own instance.
    const messageLimiter = new RateLimiter(config.rateLimits.socketMessages)
    const invalidLimiter = new RateLimiter(config.rateLimits.invalidMessages)
    let rateLimitNotified = false
    logger.event('control.open', { conn: conn.id, sockets: sockets.size })

    ws.on('pong', () => {
      state.alive = true
    })

    ws.on('message', (data: RawData, isBinary: boolean) => {
      state.alive = true

      if (!messageLimiter.tryHit('s')) {
        if (!rateLimitNotified) {
          rateLimitNotified = true
          conn.send(error('rate_limited', 'Slow down: too many messages.'))
        }
        return
      }
      rateLimitNotified = false

      const parsed = isBinary
        ? ({ ok: false, error: 'Binary frames are not supported' } as const)
        : parseClientMessage(rawToString(data))
      if (!parsed.ok) {
        invalidLimiter.hit('s')
        logger.event('control.invalid', { conn: conn.id })
        if (invalidLimiter.isLimited('s')) {
          logger.event('control.kicked', { conn: conn.id, reason: 'invalid_messages' })
          conn.close(CLOSE_POLICY, 'Too many invalid messages')
          return
        }
        conn.send(error('invalid_message', 'Invalid message.'))
        return
      }

      try {
        handle(conn, parsed.value)
      } catch (err) {
        logger.event('control.handler_error', {
          conn: conn.id,
          type: parsed.value.type,
          error: err instanceof Error ? err.name : 'unknown',
        })
        conn.send(error('server_error', 'Something went wrong.', parsed.value.type))
      }
    })

    ws.on('close', () => {
      sockets.delete(ws)
      rooms.disconnect(conn)
      logger.event('control.close', { conn: conn.id, sockets: sockets.size })
    })

    ws.on('error', () => {
      // 'close' follows; nothing to do. Never log payloads.
    })
  })

  function handle(conn: Connection, msg: ClientMessage): void {
    if (msg.type !== 'hello' && conn.clientId === undefined) {
      conn.send(error('hello_required', 'Send hello first.', msg.type))
      return
    }

    switch (msg.type) {
      case 'hello': {
        if (conn.clientId !== undefined && conn.clientId !== msg.clientId) {
          conn.send(error('forbidden', 'Client id cannot change on a connection.', msg.type))
          return
        }
        conn.clientId = msg.clientId
        conn.name = msg.name
        conn.send({
          type: 'welcome',
          bootId: deps.bootId,
          uptimeSec: Math.floor((Date.now() - deps.startedAt) / 1000),
        })
        return
      }
      case 'room:create': {
        if (!createLimiter.tryHit(conn.ip)) {
          conn.send(
            error('rate_limited', 'Too many rooms created. Try again in a minute.', msg.type),
          )
          return
        }
        reply(conn, msg.type, rooms.create(conn, msg.settings))
        return
      }
      case 'room:join': {
        if (failedJoinLimiter.isLimited(conn.ip)) {
          conn.send(error('rate_limited', 'Too many attempts. Try again in a minute.', msg.type))
          return
        }
        const result = rooms.join(conn, msg.code, msg.sessionToken)
        if (!result.ok && result.code === 'not_found') failedJoinLimiter.hit(conn.ip)
        reply(conn, msg.type, result)
        return
      }
      case 'room:join:cancel':
        rooms.cancelJoinRequest(conn)
        return
      case 'room:leave':
        rooms.leave(conn)
        return
      case 'heartbeat':
        return
      case 'me:rename':
        rooms.rename(conn, msg.name)
        return
      case 'chat:send':
        reply(conn, msg.type, chat.send(conn, msg.id, msg.text))
        return
      case 'chat:edit':
        reply(conn, msg.type, chat.edit(conn, msg.id, msg.text))
        return
      case 'chat:delete':
        reply(conn, msg.type, chat.delete(conn, msg.id))
        return
      case 'chat:typing':
        chat.typing(conn)
        return
      case 'tab:create':
        reply(conn, msg.type, tabs.create(conn, msg))
        return
      case 'tab:update-meta':
        reply(conn, msg.type, tabs.updateMeta(conn, msg))
        return
      case 'tab:close':
        reply(conn, msg.type, tabs.close(conn, msg.id))
        return
      case 'tab:lock':
        reply(conn, msg.type, tabs.lock(conn, msg.id))
        return
      case 'tab:unlock':
        reply(conn, msg.type, tabs.unlock(conn, msg.id))
        return
      case 'tab:lock-all':
        reply(conn, msg.type, tabs.setAllMine(conn, true))
        return
      case 'tab:unlock-all':
        reply(conn, msg.type, tabs.setAllMine(conn, false))
        return
      case 'admin:approve':
        reply(conn, msg.type, rooms.approve(conn, msg.requestId))
        return
      case 'admin:deny':
        reply(conn, msg.type, rooms.deny(conn, msg.requestId))
        return
      case 'admin:remove':
        reply(conn, msg.type, rooms.remove(conn, msg.memberId, msg.blockIp))
        return
      case 'admin:transfer-host':
        reply(conn, msg.type, rooms.transferHost(conn, msg.memberId))
        return
      case 'admin:update-settings':
        reply(conn, msg.type, rooms.updateSettings(conn, msg.settings))
        return
      case 'admin:delete-room':
        reply(conn, msg.type, rooms.deleteRoom(conn))
        return
    }
  }

  return {
    wss,
    close() {
      clearInterval(pingTimer)
      for (const ws of sockets.keys()) ws.terminate()
      wss.close()
    },
  }
}

function reply(conn: Connection, requestType: string, result: Result): void {
  if (!result.ok) conn.send(error(result.code, result.message, requestType))
}

function error(
  code: Extract<ServerMessage, { type: 'room:error' }>['code'],
  message: string,
  requestType?: string,
): ServerMessage {
  return {
    type: 'room:error',
    code,
    message,
    ...(requestType !== undefined ? { requestType } : {}),
  }
}

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return data.toString('utf8')
}
