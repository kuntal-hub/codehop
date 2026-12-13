import { create } from 'zustand'
import type { ErrorCode, JoinRequestView, RoomSettings } from '@codeshare/shared'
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
}

export const useRoom = create<RoomState>(() => ({
  intent: null,
  info: null,
  members: [],
  error: null,
  waiting: false,
  joinRequests: [],
}))

/** State for "not in any room". */
export const EMPTY_ROOM = {
  intent: null,
  info: null,
  members: [],
  error: null,
  waiting: false,
  joinRequests: [],
} as const satisfies RoomState
