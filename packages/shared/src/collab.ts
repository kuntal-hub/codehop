import { ROOM_CODE_REGEX } from './constants'

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** Hocuspocus document name for a tab (§2): `${roomCode}:${tabId}`. */
export function collabDocName(roomCode: string, tabId: string): string {
  return `${roomCode}:${tabId}`
}

export function parseCollabDocName(name: string): { roomCode: string; tabId: string } | null {
  const [roomCode, tabId, ...rest] = name.split(':')
  if (rest.length > 0 || roomCode === undefined || tabId === undefined) return null
  if (!ROOM_CODE_REGEX.test(roomCode) || !ULID.test(tabId)) return null
  return { roomCode, tabId }
}

/** The Y.Text inside each tab's Y.Doc that holds its content. */
export const TAB_TEXT_FIELD = 'content'
