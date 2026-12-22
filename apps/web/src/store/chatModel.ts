import type { ChatMessage } from '@codehop/shared'

/**
 * A message in the UI. `pending` = sent locally, not yet confirmed by the server (⏳).
 * `preparing` = a file being fingerprinted: it isn't sent until that is done (its `sha256` is empty).
 */
export type ChatEntry = ChatMessage & { pending?: true; preparing?: true }

/** Edits/deletes made while offline, replayed in order after reconnecting. */
export type QueuedOp = { kind: 'edit'; id: string; text: string } | { kind: 'delete'; id: string }

/** Confirmed messages first (server order), then pending ones (send order). */
function insertConfirmed(list: ChatEntry[], message: ChatEntry): ChatEntry[] {
  const firstPending = list.findIndex((m) => m.pending)
  if (firstPending < 0) return [...list, message]
  return [...list.slice(0, firstPending), message, ...list.slice(firstPending)]
}

/** A new message from the server (or the ack of our own pending one). */
export function applyIncoming(list: ChatEntry[], message: ChatMessage): ChatEntry[] {
  const i = list.findIndex((m) => m.id === message.id)
  if (i < 0) return insertConfirmed(list, message)
  const existing = list[i]
  if (existing?.pending) {
    // Our own message came back: move it into confirmed order.
    return insertConfirmed(
      list.filter((m) => m.id !== message.id),
      message,
    )
  }
  if (existing && existing.version >= message.version) return list
  return list.map((m) => (m.id === message.id ? message : m))
}

/** An edited message: the higher version wins. */
export function applyEdited(list: ChatEntry[], message: ChatMessage): ChatEntry[] {
  return list.map((m) => (m.id === message.id && message.version >= m.version ? message : m))
}

/** A deleted message becomes a placeholder. */
export function applyDeleted(list: ChatEntry[], id: string): ChatEntry[] {
  return list.map((m) => {
    if (m.id !== id) return m
    const {
      pending: _pending,
      preparing: _preparing,
      editedAt: _edited,
      file: _file,
      fileAvailable: _available,
      ...rest
    } = m
    return { ...rest, text: '', deleted: true as const }
  })
}

/** Whether a file message's file can be downloaded now (its holder is connected). */
export function applyFileStatus(list: ChatEntry[], id: string, available: boolean): ChatEntry[] {
  const i = list.findIndex((m) => m.id === id)
  const m = list[i]
  if (!m?.file || m.fileAvailable === available) return list
  const next = [...list]
  next[i] = { ...m, fileAvailable: available }
  return next
}

/**
 * State after (re)joining: the server's history, plus our still-unconfirmed messages that the
 * server doesn't know about (they will be re-sent).
 */
export function mergeJoined(
  server: ChatMessage[],
  tombstones: string[],
  local: ChatEntry[],
): ChatEntry[] {
  const known = new Set(server.map((m) => m.id))
  const dead = new Set(tombstones)
  const pending = local.filter((m) => m.pending && !known.has(m.id) && !dead.has(m.id))
  return [...server, ...pending]
}

/**
 * State after restoring a room the server had lost (§9): the union of the server's history and
 * ours, since our copy is about to be sent back to it. The higher version wins, and a deletion
 * always wins. Message ids are ULIDs, so sorting by id is sorting by time.
 */
export function mergeRestored(
  server: ChatMessage[],
  tombstones: string[],
  local: ChatEntry[],
): ChatEntry[] {
  const dead = new Set(tombstones)
  const byId = new Map<string, ChatEntry>()
  for (const m of local) if (!m.pending) byId.set(m.id, m)
  for (const m of server) {
    const mine = byId.get(m.id)
    if (!mine || m.deleted === true || (mine.deleted !== true && m.version > mine.version)) {
      byId.set(m.id, m)
    }
  }
  for (const id of dead) {
    const m = byId.get(id)
    if (m && m.deleted !== true) byId.set(id, applyDeleted([m], id)[0] ?? m)
  }
  const confirmed = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const known = new Set(byId.keys())
  const pending = local.filter((m) => m.pending && !known.has(m.id) && !dead.has(m.id))
  return [...confirmed, ...pending]
}

/**
 * The history without what the user cleared for themselves. Times are the server's, so a sender's
 * wrong clock can't hide a new message. Messages still waiting to be sent always show.
 */
export function visibleMessages(list: ChatEntry[], clearedAt: number | null): ChatEntry[] {
  if (clearedAt === null) return list
  return list.filter((m) => m.pending === true || m.createdAt > clearedAt)
}

/** The time to clear up to so that every message in `list` goes, or null if there are none. */
export function clearPoint(list: ChatEntry[]): number | null {
  let at: number | null = null
  for (const m of list) if (m.pending !== true) at = Math.max(at ?? 0, m.createdAt)
  return at
}

/** Whether to show the author/time header (VS Code chat style grouping). */
export function startsGroup(prev: ChatEntry | undefined, cur: ChatEntry): boolean {
  if (!prev) return true
  if (prev.system || cur.system) return true
  if (prev.authorId !== cur.authorId) return true
  if (prev.deleted || cur.deleted) return true
  return cur.createdAt - prev.createdAt > 5 * 60_000
}
