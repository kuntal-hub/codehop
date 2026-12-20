import type { IncomingMessage } from 'node:http'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { FILE_LIMITS } from '@codehop/shared'
import type { Logger } from '../log'
import type { FileTransferService } from '../rooms/fileTransfers'

/** What the relay needs from transfer setup: spending tickets and saying when it runs. */
export type RelayTransfers = Pick<FileTransferService, 'takeTicket' | 'relayStarted' | 'relayEnded'>

export interface RelayLimits {
  idleMs: number
  /** Longest a relay may run, however busy it is. */
  maxRelayMs: number
  maxServer: number
  maxPerIp: number
}

export interface RelayServer {
  wss: WebSocketServer
  /** Closes both sides of this transfer's relay, if one is open (the server ended the transfer). */
  closeTransfer(transferId: string): void
  /** Closes every relay, leaving the server able to take new ones. */
  closeAll(): void
  close(): void
}

const CLOSE_NORMAL = 1000
const CLOSE_GOING_AWAY = 1001
const CLOSE_POLICY = 1008
const CLOSE_TRY_LATER = 1013

/** Above this many bytes waiting to reach the requester, the holder is no longer read. */
const MAX_BUFFERED_BYTES = 1024 * 1024

/** Encrypted chunks are a little larger than the file: AES-GCM tags and framing. */
const OVERHEAD_FACTOR = 1.05

interface Relay {
  readonly transferId: string
  /** Most bytes the holder may send in all. */
  readonly maxBytes: number
  /** The ips of the sides connected so far (one entry if both share one). */
  readonly ips: Set<string>
  holder: WebSocket | undefined
  requester: WebSocket | undefined
  /** Frames the holder sent before the requester arrived (normally none: it is paused). */
  readonly early: Buffer[]
  received: number
  started: boolean
  ended: boolean
  idleTimer: NodeJS.Timeout | undefined
  /** Closes the relay at its maximum lifetime; set once, when the relay is made. */
  lifetimeTimer: NodeJS.Timeout | undefined
}

/**
 * The `/relay` socket: when two browsers can't connect directly, the holder of a file sends its
 * end-to-end encrypted chunks here and they are passed straight on to the requester. Nothing is
 * kept beyond the frame in flight, and nothing about the file or the people is logged.
 *
 * Each side connects with its own one-use ticket from the control socket. Only binary frames
 * from the holder are accepted; anything else, or more bytes than the file can take, closes both.
 */
export function createRelayServer(deps: {
  transfers: RelayTransfers
  logger: Logger
  limits?: Partial<RelayLimits>
}): RelayServer {
  const { transfers, logger } = deps
  const limits: RelayLimits = {
    idleMs: FILE_LIMITS.relayIdleMs,
    maxRelayMs: FILE_LIMITS.relayMaxMs,
    maxServer: FILE_LIMITS.relayMaxServer,
    maxPerIp: FILE_LIMITS.relayMaxPerIp,
    ...deps.limits,
  }
  const wss = new WebSocketServer({ noServer: true, maxPayload: FILE_LIMITS.relayMaxFrameBytes })
  const relays = new Map<string, Relay>()

  const relaysWithIp = (ip: string): number => {
    let n = 0
    for (const r of relays.values()) if (r.ips.has(ip)) n++
    return n
  }

  function touch(relay: Relay): void {
    clearTimeout(relay.idleTimer)
    relay.idleTimer = setTimeout(() => {
      end(relay, CLOSE_POLICY)
    }, limits.idleMs)
  }

  /** Closes both sides (once) and forgets the relay. */
  function end(relay: Relay, code: number): void {
    if (relay.ended) return
    relay.ended = true
    clearTimeout(relay.idleTimer)
    clearTimeout(relay.lifetimeTimer)
    relays.delete(relay.transferId)
    for (const ws of [relay.holder, relay.requester]) {
      if (!ws) continue
      // A paused socket would never read the peer's answer to the close frame.
      if (ws.isPaused) ws.resume()
      ws.close(code)
    }
    if (relay.started) {
      transfers.relayEnded(relay.transferId)
      logger.event('relay.ended', { relays: relays.size })
    }
  }

  function forward(relay: Relay, data: Buffer): void {
    const { holder, requester } = relay
    if (!holder || !requester) {
      relay.early.push(data)
      return
    }
    requester.send(data, { binary: true }, () => {
      if (relay.ended) return
      touch(relay)
      if (holder.isPaused && requester.bufferedAmount <= MAX_BUFFERED_BYTES) holder.resume()
    })
    if (requester.bufferedAmount > MAX_BUFFERED_BYTES) holder.pause()
  }

  function onHolderMessage(relay: Relay, data: RawData, isBinary: boolean): void {
    if (relay.ended) return
    if (!isBinary) {
      end(relay, CLOSE_POLICY)
      return
    }
    const chunk = toBuffer(data)
    // An empty frame carries nothing but would keep the relay from going idle.
    if (chunk.length === 0) {
      end(relay, CLOSE_POLICY)
      return
    }
    relay.received += chunk.length
    if (relay.received > relay.maxBytes) {
      end(relay, CLOSE_POLICY)
      return
    }
    touch(relay)
    forward(relay, chunk)
  }

  function pairUp(relay: Relay): void {
    const { holder } = relay
    if (!holder || !relay.requester) return
    relay.started = true
    transfers.relayStarted(relay.transferId)
    logger.event('relay.started', { relays: relays.size })
    for (const chunk of relay.early.splice(0)) forward(relay, chunk)
    if (!relay.ended && holder.isPaused) holder.resume()
  }

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    ws.on('error', () => undefined)
    const ticket = ticketOf(req)
    const spent = ticket === undefined ? undefined : transfers.takeTicket(ticket)
    if (!spent) {
      ws.close(CLOSE_POLICY)
      return
    }

    let relay = relays.get(spent.transferId)
    if (relay?.[spent.side]) {
      ws.close(CLOSE_POLICY)
      return
    }
    const full = relay ? false : relays.size >= limits.maxServer
    const ipFull = !relay?.ips.has(spent.ip) && relaysWithIp(spent.ip) >= limits.maxPerIp
    if (full || ipFull) {
      ws.close(CLOSE_TRY_LATER)
      return
    }
    if (!relay) {
      relay = {
        transferId: spent.transferId,
        maxBytes: Math.floor(spent.size * OVERHEAD_FACTOR) + FILE_LIMITS.relayMaxFrameBytes,
        ips: new Set(),
        holder: undefined,
        requester: undefined,
        early: [],
        received: 0,
        started: false,
        ended: false,
        idleTimer: undefined,
        lifetimeTimer: undefined,
      }
      const made = relay
      made.lifetimeTimer = setTimeout(() => {
        end(made, CLOSE_POLICY)
      }, limits.maxRelayMs)
      relays.set(relay.transferId, relay)
    }
    const r = relay
    r.ips.add(spent.ip)
    r[spent.side] = ws

    if (spent.side === 'holder') {
      // Not read until there is someone to pass its frames to.
      if (!r.requester) ws.pause()
      ws.on('message', (data, isBinary) => {
        onHolderMessage(r, data, isBinary)
      })
    } else {
      ws.on('message', () => {
        end(r, CLOSE_POLICY)
      })
    }
    ws.on('close', (code) => {
      end(r, code === CLOSE_NORMAL ? CLOSE_NORMAL : CLOSE_GOING_AWAY)
    })
    touch(r)
    pairUp(r)
  })

  function closeAll(): void {
    for (const relay of [...relays.values()]) end(relay, CLOSE_GOING_AWAY)
  }

  return {
    wss,
    closeTransfer(transferId) {
      const relay = relays.get(transferId)
      if (relay) end(relay, CLOSE_GOING_AWAY)
    },
    closeAll,
    close() {
      closeAll()
      for (const ws of wss.clients) ws.terminate()
      wss.close()
    },
  }
}

function ticketOf(req: IncomingMessage): string | undefined {
  try {
    return new URL(req.url ?? '/', 'http://localhost').searchParams.get('ticket') ?? undefined
  } catch {
    return undefined
  }
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}
