import type { ChatFile, RoomSettings, ServerMessage, TabLanguage } from '@codehop/shared'

/** One open /control socket, as seen by the room layer (transport-agnostic). */
export interface Connection {
  readonly id: number
  readonly ip: string
  readonly deviceLabel: string
  /** Set by `hello`. */
  clientId: string | undefined
  /** Derived from clientId by `hello`. */
  publicId: string | undefined
  name: string | undefined
  /** Room this socket is currently in, if any. */
  roomCode: string | undefined
  /** `ask` mode: the join request this socket is waiting on, if any. */
  pendingRequest: { roomCode: string; requestId: string } | undefined
  send(msg: ServerMessage): void
  close(code: number, reason: string): void
}

/**
 * A participant, keyed by their public memberId (derived from the room code and the private
 * clientId, so it is the same after a server restart). One member may have several live
 * connections (e.g. two browser tabs on the same device). After a restore, members the snapshots
 * mentioned exist with no connections until they come back.
 */
export interface Member {
  readonly memberId: string
  name: string
  deviceLabel: string
  /** Empty for a member known only from a restore snapshot. */
  ip: string
  /** Undefined for a member known only from a restore snapshot, until they come back. */
  publicId: string | undefined
  readonly joinedAt: number
  lastSeen: number
  readonly connections: Set<Connection>
}

export interface Room {
  readonly code: string
  readonly createdAt: number
  hostMemberId: string
  /** Bumped on every host change; part of the host secret, so older secrets lose (§9). */
  hostEpoch: number
  settings: RoomSettings
  readonly members: Map<string, Member>
  readonly blocked: { memberIds: Set<string>; ips: Set<string> }
  /** sessionToken → memberId */
  readonly sessions: Map<string, string>
  /** Newest messages, oldest first (≤ LIMITS.maxMessages). Deleted ones stay as placeholders. */
  readonly messages: StoredMessage[]
  readonly messageIndex: Map<string, StoredMessage>
  /** Ids of deleted messages (bounded). */
  readonly tombstones: Set<string>
  /** How far each member has got in the chat, by memberId (kept when they leave; bounded). */
  readonly receipts: Map<string, { delivered: number; read: number }>
  /** Open tabs in creation order (≤ LIMITS.maxTabs). Content lives in Hocuspocus. */
  readonly tabs: Map<string, StoredTab>
  /** Pending `ask`-mode join requests by requestId. */
  readonly joinRequests: Map<string, JoinRequest>
  idleTimer: NodeJS.Timeout | undefined
  /** Hands the host role over if the host stays offline (§6). */
  hostTransferTimer: NodeJS.Timeout | undefined
  /**
   * The host left and nobody was online to take over: the next member to come online becomes
   * host.
   */
  hostVacant: boolean
  /**
   * Set for a room rebuilt from client snapshots: until then, more snapshots are merged in and a
   * host secret can (re)claim the host role. Undefined for rooms created normally.
   */
  restoreUntil: number | undefined
  /** Created from an export: until then its host may import chat history (§10). */
  importUntil: number | undefined
}

/** A pending `ask`-mode join request. */
export interface JoinRequest {
  readonly requestId: string
  readonly conn: Connection
  readonly memberId: string
  readonly name: string
  readonly deviceLabel: string
  readonly ip: string
  readonly createdAt: number
  readonly expiresAt: number
  timer: NodeJS.Timeout | undefined
}

export interface StoredTab {
  readonly id: string
  title: string
  language: TabLanguage
  readonly ownerId: string
  locked: boolean
  readonly createdAt: number
  /** Pending auto-unlock after the owner went offline (§8). */
  releaseTimer: NodeJS.Timeout | undefined
  /**
   * Restored after a server restart and still empty: any member's copy may fill it, even if it is
   * locked (otherwise only the owner could bring the content back).
   */
  awaitingContent: boolean
}

export interface StoredMessage {
  readonly id: string
  readonly authorId: string
  readonly authorName: string
  text: string
  readonly createdAt: number
  editedAt: number | undefined
  version: number
  deleted: boolean
  /** Server announcement (host changes): nobody can edit it. */
  system: boolean
  /** Id of the message this one replies to. */
  readonly replyTo: string | undefined
  /** A shared file (then `text` is empty). Dropped when the message is deleted. */
  file?: ChatFile
  /**
   * The connection whose page holds the file's bytes. Cleared when that connection leaves the
   * room; only ever set for a file message.
   */
  holder?: Connection
}

export function isOnline(member: Member): boolean {
  return member.connections.size > 0
}
