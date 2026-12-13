import {
  LIMITS,
  MAX_KNOWN_MEMBERS,
  MAX_TOMBSTONES,
  type Blocklist,
  type ChatMessage,
  type RestoreSnapshot,
  type TabMeta,
} from '@codeshare/shared'
import type { ChatEntry } from '@/store/chatModel'
import type { MemberInfo, RoomInfo } from '@/store/roomModel'

/*
 * After a server restart the clients are the backup (§9): each one sends what it knows about the
 * room, and the server merges the copies. These helpers build what is sent.
 */

/**
 * Messages per frame, in bytes. The server accepts frames of up to 512 KB; this leaves room for
 * the JSON around the messages (one message is at most 100 KB).
 */
export const CHAT_BATCH_BYTES = 400 * 1024

export function buildSnapshot(input: {
  info: RoomInfo
  members: MemberInfo[]
  tabs: TabMeta[]
  hostSecret: string | undefined
  blocked: Blocklist | null
  now: number
}): RestoreSnapshot {
  const { info, members, tabs, hostSecret, blocked, now } = input
  const known = [...members]
    // Keep the most recently seen if there are too many.
    .sort((a, b) => (b.online ? now : b.lastSeen) - (a.online ? now : a.lastSeen))
    .slice(0, MAX_KNOWN_MEMBERS)
    .map((m) => ({
      memberId: m.memberId,
      name: m.name,
      deviceLabel: m.deviceLabel,
      joinedAt: m.joinedAt,
      lastSeen: m.online ? now : m.lastSeen,
    }))
  const isHost = info.viewerRole === 'host'
  return {
    createdAt: info.createdAt,
    settings: info.settings,
    hostMemberId: info.hostMemberId,
    members: known,
    tabs: tabs.slice(0, LIMITS.maxTabs),
    ...(isHost && hostSecret !== undefined ? { hostSecret } : {}),
    ...(isHost && blocked ? { blocked } : {}),
  }
}

const encoder = new TextEncoder()

export interface ChatBatch {
  messages: ChatMessage[]
  tombstones: string[]
}

/** Splits `items` into frames of at most `CHAT_BATCH_BYTES` (as JSON) and 500 items. */
export function batchBySize<T>(items: T[]): T[][] {
  const batches: T[][] = []
  let current: T[] = []
  let bytes = 0
  for (const item of items) {
    const size = encoder.encode(JSON.stringify(item)).length
    if (current.length > 0 && (bytes + size > CHAT_BATCH_BYTES || current.length >= 500)) {
      batches.push(current)
      current = []
      bytes = 0
    }
    current.push(item)
    bytes += size
  }
  if (current.length > 0) batches.push(current)
  return batches
}

/**
 * Our confirmed chat history, split into frames (see `batchBySize`). Pending messages are left
 * out: they are re-sent as ordinary messages.
 */
export function chatBatches(entries: ChatEntry[]): ChatBatch[] {
  const confirmed: ChatMessage[] = entries
    .filter((m) => m.pending !== true)
    .slice(-LIMITS.maxMessages)
    .map(({ pending: _pending, ...message }) => message)
  const tombstones = confirmed
    .filter((m) => m.deleted === true)
    .map((m) => m.id)
    .slice(-MAX_TOMBSTONES)
  const batches: ChatBatch[] = batchBySize(confirmed).map((messages) => ({
    messages,
    tombstones: [],
  }))
  // Tombstones ride on the last frame.
  const last = batches.at(-1)
  if (last) last.tombstones = tombstones
  else if (tombstones.length > 0) batches.push({ messages: [], tombstones })
  return batches
}
