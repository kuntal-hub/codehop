import type { ChatMessage } from '@codeshare/shared'

/** A message in the UI. `pending` = sent locally, not yet confirmed by the server (⏳). */
export type ChatEntry = ChatMessage & { pending?: true }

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
    const { pending: _pending, editedAt: _edited, ...rest } = m
    return { ...rest, text: '', deleted: true as const }
  })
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

/** Whether to show the author/time header (VS Code chat style grouping). */
export function startsGroup(prev: ChatEntry | undefined, cur: ChatEntry): boolean {
  if (!prev) return true
  if (prev.system || cur.system) return true
  if (prev.authorId !== cur.authorId) return true
  if (prev.deleted || cur.deleted) return true
  return cur.createdAt - prev.createdAt > 5 * 60_000
}
