import type { ChatMessage } from '@codehop/shared'

/*
 * Notifications, the pure part: the session's list of entries and the rules that decide how one
 * reaches the user (in-app toast, browser notification, or only the list).
 */

export type NotificationKind =
  'invite' | 'join-request' | 'chat' | 'reply' | 'file' | 'host' | 'room-ended' | 'people'

export interface NotificationEntry {
  id: string
  /** An entry with the same key replaces this one (e.g. `join-<requestId>`). */
  key?: string
  kind: NotificationKind
  title: string
  body?: string
  /** When it arrived (Date.now()). */
  at: number
  read: boolean
  /** What clicking the entry does. */
  open?: () => void
}

/** The list keeps this many entries, newest first. */
export const MAX_ENTRIES = 50

/**
 * Adds an entry on top. One with the same key is replaced; it stays read only if it says exactly
 * the same thing again (a join request re-sent when the host changes), since anything else is news.
 */
export function addEntry(list: NotificationEntry[], entry: NotificationEntry): NotificationEntry[] {
  const same = entry.key === undefined ? undefined : list.find((e) => e.key === entry.key)
  const unchanged = same !== undefined && same.title === entry.title && same.body === entry.body
  const next = unchanged ? { ...entry, read: same.read } : entry
  const rest = same ? list.filter((e) => e !== same) : list
  return [next, ...rest].slice(0, MAX_ENTRIES)
}

export function markAllRead(list: NotificationEntry[]): NotificationEntry[] {
  return list.some((e) => !e.read) ? list.map((e) => (e.read ? e : { ...e, read: true })) : list
}

export function unreadCount(list: NotificationEntry[]): number {
  return list.filter((e) => !e.read).length
}

export interface Delivery {
  toast: boolean
  system: boolean
}

/**
 * How a notification is shown. Do not disturb keeps everything in the list only, except urgent
 * ones (they expire and need an answer), which still toast. A browser notification is shown only
 * while the page is in the background.
 */
export function delivery(o: {
  pageActive: boolean
  dnd: boolean
  urgent: boolean
  inApp: boolean
  wantsSystem: boolean
  systemAllowed: boolean
}): Delivery {
  if (o.dnd && !o.urgent) return { toast: false, system: false }
  return {
    toast: o.inApp,
    system: !o.pageActive && !o.dnd && o.wantsSystem && o.systemAllowed,
  }
}

export type ChatNotifyPref = 'all' | 'replies' | 'off'

/** Restored or imported history arrives as live messages right after joining: stay quiet then. */
export const SETTLING_MS = 10_000

/** Whether a new chat message notifies, and as what. */
export function chatNotice(o: {
  message: ChatMessage
  you: string | undefined
  repliedToMine: boolean
  pref: ChatNotifyPref
  chatOnScreen: boolean
  pageActive: boolean
  settling: boolean
}): 'chat' | 'reply' | 'file' | null {
  const { message } = o
  if (o.pref === 'off' || message.system === true || message.deleted === true) return null
  if (message.authorId === o.you || o.settling) return null
  if (o.chatOnScreen && o.pageActive) return null
  if (o.repliedToMine) return 'reply'
  if (o.pref === 'replies') return null
  return message.file !== undefined ? 'file' : 'chat'
}
