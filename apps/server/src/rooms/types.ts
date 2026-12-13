import type { RoomSettings, ServerMessage } from '@codeshare/shared'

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
  idleTimer: NodeJS.Timeout | undefined
}

export function isOnline(member: Member): boolean {
  return member.connections.size > 0
}
