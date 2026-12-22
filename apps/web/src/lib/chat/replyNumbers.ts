import { visibleMessages, type ChatEntry } from '@/store/chatModel'

/*
 * The numbers the terminal's `reply <number>` uses. They count back from the newest message, so 1
 * is always the latest one, and they shift as messages arrive.
 */

export interface ReplyNumbers {
  /** Message ids, newest first: number n is `ids[n - 1]`. */
  ids: readonly string[]
  numberOf: ReadonlyMap<string, number>
}

/** Whether a message can be replied to: shown, on the server, not deleted, not an announcement. */
function canReplyTo(m: ChatEntry): boolean {
  return m.system !== true && m.deleted !== true && m.pending !== true
}

let cached: { messages: ChatEntry[]; clearedAt: number | null; value: ReplyNumbers } | null = null

export function replyNumbers(messages: ChatEntry[], clearedAt: number | null): ReplyNumbers {
  // Every number on screen asks for this on every change: work it out once per list.
  if (cached?.messages === messages && cached.clearedAt === clearedAt) return cached.value
  const ids = visibleMessages(messages, clearedAt)
    .filter(canReplyTo)
    .map((m) => m.id)
    .reverse()
  const value = { ids, numberOf: new Map(ids.map((id, i) => [id, i + 1])) }
  cached = { messages, clearedAt, value }
  return value
}

/** Whether a terminal line is a reply being written: the numbers must not move under it. */
export function isWritingReply(input: string): boolean {
  return /^\s*(\/?reply|chat\s+reply)(\s|$)/i.test(input)
}
