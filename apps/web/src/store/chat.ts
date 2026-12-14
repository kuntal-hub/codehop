import { create } from 'zustand'
import type { ChatEntry, QueuedOp } from './chatModel'

interface ChatState {
  messages: ChatEntry[]
  /** Edits/deletes made while offline. */
  queued: QueuedOp[]
  /** memberId → time the "typing…" hint expires. */
  typing: Record<string, number>
  /** Id of the message the composer is replying to. */
  replyingTo: string | null
}

export const useChat = create<ChatState>(() => ({
  messages: [],
  queued: [],
  typing: {},
  replyingTo: null,
}))
