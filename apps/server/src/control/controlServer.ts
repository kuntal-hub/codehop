import type { IncomingMessage } from 'node:http'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import {
  FILE_LIMITS,
  parseClientMessage,
  type ClientMessage,
  type ServerMessage,
} from '@codehop/shared'
import type { ContentBudget } from '../budget'
import type { ServerConfig } from '../config'
import { derivePublicId } from '../crypto'
import { deviceLabelFromUserAgent } from '../deviceLabel'
import { getClientIp } from '../ip'
import { InviteService } from '../invites'
import { PresenceService } from '../presence'
import type { Logger } from '../log'
import { RateLimiter } from '../rateLimit'
import type { Result, RoomManager } from '../rooms/RoomManager'
import { ChatService } from '../rooms/chat'
import { FileTransferService } from '../rooms/fileTransfers'
import type { TabService } from '../rooms/tabs'
import type { Connection } from '../rooms/types'

/** WebSocket close code for policy violations (RFC 6455). */
const CLOSE_POLICY = 1008

export interface ControlServerDeps {
  config: ServerConfig
  rooms: RoomManager
  tabs: TabService
  budget: ContentBudget
  logger: Logger
  /** Current boot id (changes on a test-only restart). */
  bootId: () => string
  uptimeMs: () => number
}

export interface ControlServer {
  wss: WebSocketServer
  /** File transfer setup; the relay spends its tickets and reports when it runs. */
  transfers: FileTransferService
  /** Drops every control socket (test-only restart). */
  disconnectAll(): void
  close(): void
}

export function createControlServer(deps: ControlServerDeps): ControlServer {
  const { config, rooms, tabs, logger } = deps
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxPayloadBytes })
  const chat = new ChatService(rooms, deps.budget, logger)
  const transfers = new FileTransferService(rooms, chat, logger)
  const presence = new PresenceService(rooms)
  const invites = new InviteService(rooms, presence, logger, { ttlMs: config.inviteTtlMs })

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
      publicId: undefined,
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
    const bulkLimiter = new RateLimiter(BULK_CHAT_LIMIT)
    const signalLimiter = new RateLimiter({
      limit: FILE_LIMITS.signalLimitPerMin,
      windowMs: 60_000,
    })
    const receiptLimiter = new RateLimiter(RECEIPT_LIMIT)
    const invalidLimiter = new RateLimiter(config.rateLimits.invalidMessages)
    const presenceLimiter = new RateLimiter(PRESENCE_SYNC_LIMIT)
    const inviteLimiter = new RateLimiter(config.rateLimits.invites)
    const joinPersonLimiter = new RateLimiter(JOIN_PERSON_LIMIT)
    let rateLimitNotified = false
    logger.event('control.open', { conn: conn.id, sockets: sockets.size })

    ws.on('pong', () => {
      state.alive = true
    })

    ws.on('message', (data: RawData, isBinary: boolean) => {
      state.alive = true

      // Restored or imported chat history arrives in many frames at once, and file transfer
      // setup trades many ICE candidates: those have their own, looser limits instead of the
      // general one. Receipts have one too, so reading a busy chat never blocks writing in it.
      const limiter = isBulkChat(data, isBinary)
        ? bulkLimiter
        : isFrame(data, isBinary, 'file:signal')
          ? signalLimiter
          : isFrame(data, isBinary, 'chat:receipt')
            ? receiptLimiter
            : messageLimiter
      if (!limiter.tryHit('s')) {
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

      const msg = parsed.value
      if (msg.type === 'presence:sync' && !presenceLimiter.tryHit('s')) {
        conn.send(error('rate_limited', 'Too many presence updates.', msg.type))
        return
      }
      if (msg.type === 'invite:send' && !inviteLimiter.tryHit('s')) {
        conn.send(error('rate_limited', 'Too many invitations. Try again in a minute.', msg.type))
        return
      }
      if (msg.type === 'room:join-person' && !joinPersonLimiter.tryHit('s')) {
        conn.send(error('rate_limited', 'Too many attempts. Try again in a minute.', msg.type))
        return
      }

      try {
        handle(conn, msg)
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
      // Presence first, so leaving the room doesn't briefly show "online" to others.
      presence.disconnect(conn)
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
        conn.publicId = derivePublicId(msg.clientId)
        conn.name = msg.name
        conn.send({
          type: 'welcome',
          bootId: deps.bootId(),
          uptimeSec: Math.floor(deps.uptimeMs() / 1000),
          restoreWindowSec: Math.floor(config.restoreWindowMs / 1000),
          publicId: conn.publicId,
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
        reply(conn, msg.type, rooms.create(conn, msg.settings, msg.fromImport === true))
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
      case 'room:restore': {
        if (failedJoinLimiter.isLimited(conn.ip)) {
          conn.send(error('rate_limited', 'Too many attempts. Try again in a minute.', msg.type))
          return
        }
        const result = rooms.restore(conn, msg.code, msg.snapshot)
        if (!result.ok && result.code === 'not_found') failedJoinLimiter.hit(conn.ip)
        reply(conn, msg.type, result)
        return
      }
      case 'room:import:chat':
        reply(conn, msg.type, chat.importBatch(conn, msg.messages))
        return
      case 'room:restore:chat':
        reply(conn, msg.type, chat.restoreBatch(conn, msg.code, msg.messages, msg.tombstones))
        return
      case 'room:join-person': {
        const code = presence.joinableRoomOf(conn, msg.publicId)
        if (code === undefined) {
          conn.send(
            error('not_found', 'They aren’t hosting a room you can join right now.', msg.type),
          )
          return
        }
        reply(conn, msg.type, rooms.join(conn, code, undefined))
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
        if (conn.publicId !== undefined) presence.refresh(conn.publicId)
        return
      case 'presence:sync':
        presence.sync(conn, msg.people, msg.visible)
        return
      case 'invite:send':
        reply(conn, msg.type, invites.send(conn, msg.to))
        return
      case 'invite:accept':
        reply(conn, msg.type, invites.accept(conn, msg.inviteId))
        return
      case 'invite:decline':
        reply(conn, msg.type, invites.decline(conn, msg.inviteId))
        return
      case 'chat:send':
        reply(conn, msg.type, chat.send(conn, msg.id, msg.text, msg.replyTo))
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
      case 'chat:receipt':
        reply(conn, msg.type, chat.receipt(conn, msg.delivered, msg.read))
        return
      case 'chat:send-file':
        reply(conn, msg.type, chat.sendFile(conn, msg.id, msg.file, msg.replyTo))
        return
      case 'chat:file-claim':
        reply(conn, msg.type, chat.claim(conn, msg.ids))
        return
      case 'file:request':
        reply(conn, msg.type, transfers.request(conn, msg.messageId, msg.transferId))
        return
      case 'file:signal':
        reply(conn, msg.type, transfers.signal(conn, msg.transferId, msg.signal))
        return
      case 'file:cancel':
        reply(conn, msg.type, transfers.cancel(conn, msg.transferId, msg.reason))
        return
      case 'file:done':
        reply(conn, msg.type, transfers.done(conn, msg.transferId))
        return
      case 'file:relay':
        reply(conn, msg.type, transfers.relay(conn, msg.transferId))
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
    transfers,
    disconnectAll() {
      for (const ws of sockets.keys()) ws.terminate()
    },
    close() {
      clearInterval(pingTimer)
      invites.dispose()
      transfers.dispose()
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

/** `room:join-person` per socket. */
const JOIN_PERSON_LIMIT = { limit: 10, windowMs: 60_000 }

/** `presence:sync` per socket: sent on connect and whenever the list or the switch changes. */
const PRESENCE_SYNC_LIMIT = { limit: 20, windowMs: 60_000 }

/** `chat:receipt` per socket; clients send at most one a second. */
const RECEIPT_LIMIT = { limit: 90, windowMs: 60_000 }

/** Frames of restored or imported chat history (500 messages of 100 KB need ~125 frames). */
const BULK_CHAT_LIMIT = { limit: 150, windowMs: 60_000 }

/** Cheap check of a raw frame's type, before parsing, to pick the rate limiter. */
function isFrame(data: RawData, isBinary: boolean, type: ClientMessage['type']): boolean {
  if (isBinary) return false
  const head = (Buffer.isBuffer(data) ? data : Buffer.from(rawToString(data))).subarray(0, 40)
  return head.toString('utf8').startsWith(`{"type":"${type}"`)
}

function isBulkChat(data: RawData, isBinary: boolean): boolean {
  return isFrame(data, isBinary, 'room:restore:chat') || isFrame(data, isBinary, 'room:import:chat')
}

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return data.toString('utf8')
}
