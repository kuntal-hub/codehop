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

/** A frame stays well under the server's 1 MB message limit. */
export const CHAT_BATCH_BYTES = 512 * 1024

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

/**
 * Our confirmed chat history, split into frames of at most 500 messages and ~512 KB. Pending
 * messages are left out: they are re-sent as ordinary messages.
 */
export function chatBatches(entries: ChatEntry[]): ChatBatch[] {
  const confirmed = entries.filter((m) => m.pending !== true).slice(-LIMITS.maxMessages)
  const tombstones = confirmed
    .filter((m) => m.deleted === true)
    .map((m) => m.id)
    .slice(-MAX_TOMBSTONES)
  const batches: ChatBatch[] = []
  let current: ChatMessage[] = []
  let bytes = 0
  for (const entry of confirmed) {
    const { pending: _pending, ...message } = entry
    const size = encoder.encode(JSON.stringify(message)).length
    if (current.length > 0 && (bytes + size > CHAT_BATCH_BYTES || current.length >= 500)) {
      batches.push({ messages: current, tombstones: [] })
      current = []
      bytes = 0
    }
    current.push(message)
    bytes += size
  }
  if (current.length > 0 || tombstones.length > 0) {
    batches.push({ messages: current, tombstones: [] })
  }
  // Tombstones ride on the last frame.
  const last = batches.at(-1)
  if (last) last.tombstones = tombstones
  return batches
}
