import { create } from 'zustand'
import type {
  Blocklist,
  ErrorCode,
  JoinRequestView,
  RoomExport,
  RoomSettings,
} from '@codeshare/shared'
import type { MemberInfo, RoomInfo } from './roomModel'

/** What the user wants: replayed after every (re)connect until it succeeds or fails. */
export type RoomIntent =
  { kind: 'create'; settings: Partial<RoomSettings> } | { kind: 'join'; code: string } | null

/** Why we're not in the room: a server error, or how a join request / the room ended. */
export type RoomErrorCode = ErrorCode | 'denied' | 'expired' | 'ended'

export interface RoomError {
  code: RoomErrorCode
  message: string
}

interface RoomState {
  intent: RoomIntent
  info: RoomInfo | null
  members: MemberInfo[]
  error: RoomError | null
  /** `ask` mode: our join request is waiting for the host. */
  waiting: boolean
  /** Host only: people waiting to join. */
  joinRequests: JoinRequestView[]
  /** Host only: who is blocked (kept so the room can be restored after a server restart). */
  blocked: Blocklist | null
  /** The server restarted and lost the room: waiting for a member to bring it back (§9). */
  reconnecting: boolean
  /** A copy of the room kept when the host ended it, for the ended screen's export (§6). */
  endedExport: RoomExport | null
}

export const useRoom = create<RoomState>(() => ({
  intent: null,
  info: null,
  members: [],
  error: null,
  waiting: false,
  joinRequests: [],
  blocked: null,
  reconnecting: false,
  endedExport: null,
}))

/** State for "not in any room". */
export const EMPTY_ROOM = {
  intent: null,
  info: null,
  members: [],
  error: null,
  waiting: false,
  joinRequests: [],
  blocked: null,
  reconnecting: false,
  endedExport: null,
} as const satisfies RoomState
