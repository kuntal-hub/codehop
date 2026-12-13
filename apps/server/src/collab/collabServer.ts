import type { IncomingMessage } from 'node:http'
import {
  Hocuspocus,
  type Connection as DocConnection,
  type DirectConnection,
} from '@hocuspocus/server'
import * as decoding from 'lib0/decoding'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import * as Y from 'yjs'
import {
  LIMITS,
  TAB_TEXT_FIELD,
  colorForMember,
  collabDocName,
  parseCollabDocName,
  utf8ByteLength,
  type CollabStateless,
} from '@codeshare/shared'
import type { ContentBudget } from '../budget'
import type { ServerConfig } from '../config'
import type { Logger } from '../log'
import type { RoomManager } from '../rooms/RoomManager'
import type { TabContentStore } from '../rooms/tabs'
import type { Member, Room } from '../rooms/types'

/** What we attach to every authenticated document connection. */
export interface CollabContext {
  roomCode: string
  tabId: string
  memberId: string
}

export interface CollabServerDeps {
  config: ServerConfig
  rooms: RoomManager
  budget: ContentBudget
  logger: Logger
}

export interface CollabServer extends TabContentStore {
  wss: WebSocketServer
  hocuspocus: Hocuspocus
  /** Drops every editor connection (test-only restart). */
  disconnectAll(): void
  close(): Promise<void>
}

/** Y.js sync protocol constants (y-protocols/sync) and Hocuspocus message types. */
const MESSAGE_SYNC = 0
const MESSAGE_SYNC_REPLY = 4
const SYNC_STEP_2 = 1
const SYNC_UPDATE = 2

/** A big paste or the first sync of a full 1 MB tab must fit in one frame. */
const MAX_COLLAB_FRAME = 4 * 1024 * 1024
/** Tell a client about refused edits at most this often. */
const REJECT_NOTICE_INTERVAL_MS = 1000

/**
 * `/collab`: Hocuspocus, fed by our own `ws` server (Hocuspocus 4 takes any WebSocket-like object
 * plus a Fetch `Request` and expects us to forward frames and the close event).
 *
 * - No persistence. Each tab's document is kept alive by a server-side direct connection until the
 *   tab is closed or the room ends; otherwise Hocuspocus would drop it when the last editor leaves.
 * - Locks (§8) are enforced with `connection.readOnly`, toggled live when a lock changes. A
 *   read-only connection's updates are never applied or broadcast.
 * - Updates that would push a tab past 1 MB are refused the same way.
 * - When an edit is refused the client gets a stateless `rejected` notice so it can reload the tab.
 * - Presence (awareness) is rewritten on the way through: every cursor carries the sender's real
 *   name, memberId and colour, so nobody can spoof another member or inject CSS via a colour.
 */
export function createCollabServer(deps: CollabServerDeps): CollabServer {
  const { config, rooms, budget, logger } = deps
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_COLLAB_FRAME })
  /** docName → direct connection that keeps the document in memory. */
  const keepAlive = new Map<string, Promise<DirectConnection | null>>()
  /** Connections made read-only for a single message (size limit), restored afterwards. */
  const tempReadOnly = new WeakSet<DocConnection>()
  const lastNotice = new WeakMap<DocConnection, number>()
  /** docName → tab text length last counted against the content budget. */
  const sizes = new Map<string, number>()

  const tabFor = (ctx: CollabContext) => rooms.getRoom(ctx.roomCode)?.tabs.get(ctx.tabId)

  /**
   * Whether this connection may change the tab. While a restored tab is still empty, anyone's copy
   * may fill it; otherwise a lock leaves only its owner (§8).
   */
  const canWrite = (ctx: CollabContext): boolean => {
    const room = rooms.getRoom(ctx.roomCode)
    const tab = room?.tabs.get(ctx.tabId)
    if (!room || !tab) return false
    if (tab.awaitingContent && rooms.isRestoring(room)) return true
    return !tab.locked || tab.ownerId === ctx.memberId
  }

  const accessChanged = (roomCode: string, tabId: string): void => {
    forEachConnection(
      roomCode,
      (connection, ctx) => {
        connection.readOnly = !canWrite(ctx)
      },
      tabId,
    )
  }

  const notify = (connection: DocConnection, reason: CollabStateless['reason']): void => {
    const now = Date.now()
    if (now - (lastNotice.get(connection) ?? 0) < REJECT_NOTICE_INTERVAL_MS) return
    lastNotice.set(connection, now)
    const payload: CollabStateless = { event: 'rejected', reason }
    connection.sendStateless(JSON.stringify(payload))
  }

  const hocuspocus = new Hocuspocus({
    name: 'codeshare',
    quiet: true,
    timeout: 60_000,

    onAuthenticate({ token, documentName, connectionConfig }) {
      const parsed = parseCollabDocName(documentName)
      const room = parsed ? rooms.getRoom(parsed.roomCode) : undefined
      const memberId = room?.sessions.get(token)
      const tab = parsed ? room?.tabs.get(parsed.tabId) : undefined
      if (!parsed || !room || memberId === undefined || !room.members.has(memberId) || !tab) {
        logger.event('collab.denied', {})
        return Promise.reject(Object.assign(new Error('forbidden'), { reason: 'forbidden' }))
      }
      const context: CollabContext = { roomCode: parsed.roomCode, tabId: parsed.tabId, memberId }
      connectionConfig.readOnly = !canWrite(context)
      return Promise.resolve(context)
    },

    beforeHandleMessage({ connection, document, update, context }) {
      const ctx = context as CollabContext
      const sync = readSyncPayload(update)
      if (!sync) return Promise.resolve()

      const hasNewChanges = () =>
        sync.kind === 'update' || !Y.snapshotContainsUpdate(Y.snapshot(document), sync.payload)

      if (!canWrite(ctx)) {
        // Already read-only (set on lock); make sure, then tell the client its edit was refused.
        connection.readOnly = true
        if (hasNewChanges()) notify(connection, 'locked')
        return Promise.resolve()
      }
      if (wouldExceedLimit(document, sync.payload) && hasNewChanges()) {
        connection.readOnly = true
        tempReadOnly.add(connection)
        notify(connection, 'too_large')
        logger.event('collab.too_large', {})
      } else if (
        tabFor(ctx)?.awaitingContent !== true &&
        !budget.fits(safeInsertedBytes(sync.payload)) &&
        hasNewChanges()
      ) {
        // Restored content is always taken back; anything new needs room in the budget.
        connection.readOnly = true
        tempReadOnly.add(connection)
        notify(connection, 'server_full')
        logger.event('collab.server_full', {})
      }
      return Promise.resolve()
    },

    onChange({ documentName, document }) {
      const length = document.getText(TAB_TEXT_FIELD).length
      budget.add(length - (sizes.get(documentName) ?? 0))
      sizes.set(documentName, length)
      // A restored tab got its content back: normal lock rules from now on.
      const parsed = parseCollabDocName(documentName)
      const tab = parsed ? rooms.getRoom(parsed.roomCode)?.tabs.get(parsed.tabId) : undefined
      if (parsed && tab?.awaitingContent && length > 0) {
        tab.awaitingContent = false
        accessChanged(parsed.roomCode, parsed.tabId)
      }
      return Promise.resolve()
    },

    beforeHandleAwareness({ context, states, removedClients, document }) {
      const ctx = context as CollabContext | undefined
      if (!ctx) return Promise.resolve()
      const member = rooms.getRoom(ctx.roomCode)?.members.get(ctx.memberId)
      if (!member) {
        states.clear()
        removedClients.clear()
        return Promise.resolve()
      }
      for (const [clientId, state] of states) states.set(clientId, sanitizePresence(state, member))
      // Only let a member clear presence that is theirs.
      for (const clientId of removedClients) {
        const current = document.awareness.getStates().get(clientId) as PresenceState | undefined
        if (current && current.user?.memberId !== member.memberId) removedClients.delete(clientId)
      }
      return Promise.resolve()
    },

    afterHandleMessage({ connection, context }) {
      if (tempReadOnly.delete(connection)) connection.readOnly = !canWrite(context as CollabContext)
      return Promise.resolve()
    },
  })

  let alive = new WeakMap<WebSocket, boolean>()
  const sockets = new Set<WebSocket>()
  const pingTimer = setInterval(() => {
    for (const ws of sockets) {
      if (alive.get(ws) === false) {
        ws.terminate()
        continue
      }
      alive.set(ws, false)
      ws.ping()
    }
  }, config.pingIntervalMs)
  pingTimer.unref()

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    sockets.add(ws)
    alive.set(ws, true)
    const client = hocuspocus.handleConnection(ws, toFetchRequest(req))
    logger.event('collab.open', { sockets: sockets.size })

    ws.on('message', (data: RawData, isBinary: boolean) => {
      alive.set(ws, true)
      if (!isBinary) {
        ws.close(1003, 'Binary frames only')
        return
      }
      client.handleMessage(toUint8Array(data))
    })
    ws.on('pong', () => {
      alive.set(ws, true)
      client.touch()
    })
    ws.on('close', (code: number, reason: Buffer) => {
      sockets.delete(ws)
      client.handleClose({ code, reason: reason.toString('utf8') })
      logger.event('collab.close', { sockets: sockets.size })
    })
    ws.on('error', () => {
      // 'close' follows. Never log payloads.
    })
  })

  // A member who left for good loses access to every tab of the room immediately.
  rooms.events.memberRemoved.add((room: Room, member) => {
    forEachConnection(room.code, (connection, ctx) => {
      if (ctx.memberId === member.memberId) connection.close()
    })
  })

  function forEachConnection(
    roomCode: string,
    fn: (connection: DocConnection, ctx: CollabContext) => void,
    tabId?: string,
  ): void {
    for (const [name, document] of hocuspocus.documents) {
      const parsed = parseCollabDocName(name)
      if (parsed?.roomCode !== roomCode || (tabId !== undefined && parsed.tabId !== tabId)) continue
      for (const connection of document.connections.keys()) {
        fn(connection, connection.context as CollabContext)
      }
    }
  }

  return {
    wss,
    hocuspocus,

    openTab(roomCode, tabId, initialContent) {
      const name = collabDocName(roomCode, tabId)
      if (keepAlive.has(name)) return
      const opened = hocuspocus
        .openDirectConnection(name, { system: true })
        .then(async (direct) => {
          if (initialContent) {
            await direct.transact((doc) => {
              doc.getText(TAB_TEXT_FIELD).insert(0, initialContent)
            })
          }
          return direct
        })
        .catch(() => {
          logger.event('collab.open_failed', {})
          return null
        })
      keepAlive.set(name, opened)
    },

    closeTab(roomCode, tabId) {
      const name = collabDocName(roomCode, tabId)
      const opened = keepAlive.get(name)
      keepAlive.delete(name)
      budget.add(-(sizes.get(name) ?? 0))
      sizes.delete(name)
      hocuspocus.closeConnections(name)
      void opened?.then((direct) => direct?.disconnect()).catch(() => undefined)
    },

    accessChanged,

    disconnectAll() {
      for (const ws of sockets) ws.terminate()
    },

    async close() {
      clearInterval(pingTimer)
      for (const ws of sockets) ws.terminate()
      sockets.clear()
      alive = new WeakMap()
      wss.close()
      hocuspocus.closeConnections()
      const opened = [...keepAlive.values()]
      keepAlive.clear()
      await Promise.allSettled(opened.map(async (p) => (await p)?.disconnect()))
    },
  }
}

interface PresenceState {
  user?: { name: string; memberId: string; color: string; colorLight: string }
  selection?: unknown
  cursor?: unknown
}

/**
 * Keeps only the presence fields the editors use (y-monaco: `selection`, y-codemirror: `cursor`)
 * and replaces `user` with the authenticated member's identity.
 */
export function sanitizePresence(state: Record<string, unknown>, member: Member): PresenceState {
  const out: PresenceState = {
    user: { name: member.name, memberId: member.memberId, ...colorForMember(member.memberId) },
  }
  for (const key of ['selection', 'cursor'] as const) {
    const value = state[key]
    if (value === null || isRange(value)) out[key] = value
  }
  return out
}

function isRange(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const { anchor, head } = value as { anchor?: unknown; head?: unknown }
  return typeof anchor === 'object' && anchor !== null && typeof head === 'object' && head !== null
}

/** Extracts the Yjs update carried by a sync step 2 or update message, if this is one. */
export function readSyncPayload(
  message: Uint8Array,
): { kind: 'step2' | 'update'; payload: Uint8Array } | null {
  try {
    const decoder = decoding.createDecoder(message)
    decoding.readVarString(decoder) // document name (+ optional session id)
    const type = decoding.readVarUint(decoder)
    if (type !== MESSAGE_SYNC && type !== MESSAGE_SYNC_REPLY) return null
    const syncType = decoding.readVarUint(decoder)
    if (syncType !== SYNC_STEP_2 && syncType !== SYNC_UPDATE) return null
    return {
      kind: syncType === SYNC_STEP_2 ? 'step2' : 'update',
      payload: decoding.readVarUint8Array(decoder),
    }
  } catch {
    return null
  }
}

/** UTF-8 bytes of text an update inserts (deletions in the same update are not credited). */
export function insertedBytes(update: Uint8Array): number {
  let bytes = 0
  for (const struct of Y.decodeUpdate(update).structs) {
    if (!(struct instanceof Y.Item)) continue
    const content = struct.content
    bytes +=
      content instanceof Y.ContentString
        ? utf8ByteLength(content.str)
        : utf8ByteLength(JSON.stringify(content.getContent()))
  }
  return bytes
}

function safeInsertedBytes(update: Uint8Array): number {
  try {
    return insertedBytes(update)
  } catch {
    return 0 // malformed: Hocuspocus rejects it while applying
  }
}

function wouldExceedLimit(doc: Y.Doc, update: Uint8Array): boolean {
  let added: number
  try {
    added = insertedBytes(update)
  } catch {
    return false // malformed: Hocuspocus rejects it while applying
  }
  if (added === 0) return false
  const text = doc.getText(TAB_TEXT_FIELD)
  // Cheap upper bound first (a UTF-16 unit is at most 3 UTF-8 bytes), exact count only near the limit.
  if (text.length * 3 + added <= LIMITS.maxTabBytes) return false
  return utf8ByteLength(text.toString()) + added > LIMITS.maxTabBytes
}

function toFetchRequest(req: IncomingMessage): Request {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value)
  }
  return new Request(new URL(req.url ?? '/', 'http://localhost'), { headers })
}

function toUint8Array(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}
