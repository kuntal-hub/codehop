import type { RoomSettings, ServerMessage, TabLanguage } from '@codeshare/shared'

/** One open /control socket, as seen by the room layer (transport-agnostic). */
export interface Connection {
  readonly id: number
  readonly ip: string
  readonly deviceLabel: string
  /** Set by `hello`. */
  clientId: string | undefined
  name: string | undefined
  /** Room this socket is currently in, if any. */
  roomCode: string | undefined
  send(msg: ServerMessage): void
  close(code: number, reason: string): void
}

/**
 * A participant. Keyed by the private clientId; one member may have several live connections
 * (e.g. two browser tabs on the same device).
 */
export interface Member {
  readonly clientId: string
  readonly memberId: string
  name: string
  deviceLabel: string
  ip: string
  readonly joinedAt: number
  lastSeen: number
  readonly connections: Set<Connection>
}

export interface Room {
  readonly code: string
  readonly createdAt: number
  hostClientId: string
  hostSecretHash: string
  settings: RoomSettings
  readonly members: Map<string, Member>
  readonly blocked: { clientIds: Set<string>; ips: Set<string> }
  /** sessionToken → clientId */
  readonly sessions: Map<string, string>
  /** Newest messages, oldest first (≤ LIMITS.maxMessages). Deleted ones stay as placeholders. */
  readonly messages: StoredMessage[]
  readonly messageIndex: Map<string, StoredMessage>
  /** Ids of deleted messages (bounded). */
  readonly tombstones: Set<string>
  /** Open tabs in creation order (≤ LIMITS.maxTabs). Content lives in Hocuspocus. */
  readonly tabs: Map<string, StoredTab>
  idleTimer: NodeJS.Timeout | undefined
}

/** Tab metadata as the server keeps it: the public fields plus the owner's private clientId. */
export interface StoredTab {
  readonly id: string
  title: string
  language: TabLanguage
  readonly ownerClientId: string
  readonly ownerId: string
  locked: boolean
  readonly createdAt: number
  /** Pending auto-unlock after the owner went offline (§8). */
  releaseTimer: NodeJS.Timeout | undefined
}

/** A chat message as the server keeps it: the public fields plus the author's private clientId. */
export interface StoredMessage {
  readonly id: string
  readonly authorClientId: string
  readonly authorId: string
  readonly authorName: string
  text: string
  readonly createdAt: number
  editedAt: number | undefined
  version: number
  deleted: boolean
}

export function isOnline(member: Member): boolean {
  return member.connections.size > 0
}
