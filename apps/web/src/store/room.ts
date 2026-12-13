import { create } from 'zustand'
import type { ErrorCode, RoomSettings } from '@codeshare/shared'
import type { MemberInfo, RoomInfo } from './roomModel'

/** What the user wants: replayed after every (re)connect until it succeeds or fails. */
export type RoomIntent =
  { kind: 'create'; settings: Partial<RoomSettings> } | { kind: 'join'; code: string } | null

export interface RoomError {
  code: ErrorCode
  message: string
}

interface RoomState {
  intent: RoomIntent
  info: RoomInfo | null
  members: MemberInfo[]
  error: RoomError | null
}

export const useRoom = create<RoomState>(() => ({
  intent: null,
  info: null,
  members: [],
  error: null,
}))
