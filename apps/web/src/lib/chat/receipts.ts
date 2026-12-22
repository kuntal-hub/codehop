import type { Receipt, RoomView } from '@codehop/shared'
import { useChat } from '@/store/chat'
import { mergeReceipts } from '@/store/receiptsModel'
import { useRoom } from '@/store/room'
import { control } from '../connection'

/*
 * Delivery and read receipts (the ticks on a message). This page tells the room how far it has
 * got, as the server time of the newest message it has received and had on screen; everyone
 * compares those times with their own messages.
 */

/** At most one receipt goes out in this time; the newest one says it all. */
const SEND_INTERVAL_MS = 1000
/** Receiving and reading usually happen together: wait a moment to say both at once. */
const GATHER_MS = 60

const NONE = { delivered: 0, read: 0 }

/** The server knows receipts (an older one would count them as invalid messages). */
let supported = false
let mine = { ...NONE }
let sent = { ...NONE }
let lastSentAt = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** The time of the newest message from anyone else. */
function newestFromOthers(): number {
  const you = useRoom.getState().info?.you
  let at = 0
  for (const m of useChat.getState().messages) {
    if (m.pending !== true && m.system !== true && m.authorId !== you) {
      at = Math.max(at, m.createdAt)
    }
  }
  return at
}

function schedule(): void {
  if (!supported || timer !== undefined) return
  if (mine.delivered <= sent.delivered && mine.read <= sent.read) return
  const wait = Math.max(GATHER_MS, lastSentAt + SEND_INTERVAL_MS - Date.now())
  timer = setTimeout(() => {
    timer = undefined
    // Offline: it goes out after rejoining (see receiptsJoined).
    if (!supported || !control.send({ type: 'chat:receipt', ...mine })) return
    sent = { ...mine }
    lastSentAt = Date.now()
  }, wait)
}

/** Everything in the history has reached this page. */
export function noteDelivered(): void {
  mine.delivered = Math.max(mine.delivered, newestFromOthers())
  schedule()
}

/** The newest message is on screen, in front of the user. */
export function noteRead(): void {
  const at = newestFromOthers()
  mine = { delivered: Math.max(mine.delivered, at), read: Math.max(mine.read, at) }
  schedule()
}

/**
 * After (re)joining, once the history is in the store. The server may have lost what we told it
 * (a restart), so anything it doesn't have is sent again.
 */
export function receiptsJoined(state: RoomView, sameRoom: boolean): void {
  if (!sameRoom) resetReceipts()
  supported = state.receipts !== undefined
  const known = state.receipts?.find((r) => r.memberId === state.you) ?? NONE
  sent = { delivered: known.delivered, read: known.read }
  mine = {
    delivered: Math.max(mine.delivered, sent.delivered),
    read: Math.max(mine.read, sent.read),
  }
  noteDelivered()
}

export function onReceipt(receipt: Receipt): void {
  useChat.setState((s) => ({ receipts: mergeReceipts(s.receipts, [receipt]) }))
}

export function resetReceipts(): void {
  clearTimeout(timer)
  timer = undefined
  supported = false
  mine = { ...NONE }
  sent = { ...NONE }
}
