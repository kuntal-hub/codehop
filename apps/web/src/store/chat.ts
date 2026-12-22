import { useMemo } from 'react'
import { create } from 'zustand'
import { visibleMessages, type ChatEntry, type QueuedOp } from './chatModel'
import type { Receipts } from './receiptsModel'

interface ChatState {
  /**
   * The room's history as this page knows it, including messages the user cleared: it is the backup
   * a restarted server is restored from. Show `visibleMessages`, not this.
   */
  messages: ChatEntry[]
  /** Messages up to this server time were cleared by the user, for themselves only. */
  clearedAt: number | null
  /** Edits/deletes made while offline. */
  queued: QueuedOp[]
  /** memberId → time the "typing…" hint expires. */
  typing: Record<string, number>
  /** How far everyone has got (the ticks on your messages). */
  receipts: Receipts
  /** Id of the message the composer is replying to. */
  replyingTo: string | null
  /** The message being written: kept here so switching to or from chat mode doesn't lose it. */
  draft: string
  /** Chat mode: the message being edited in the composer, and its new text. */
  editing: { id: string; text: string } | null
}

export const useChat = create<ChatState>(() => ({
  messages: [],
  clearedAt: null,
  queued: [],
  typing: {},
  receipts: {},
  replyingTo: null,
  draft: '',
  editing: null,
}))

/** The messages to show: the history without what the user cleared. */
export function useVisibleMessages(): ChatEntry[] {
  const messages = useChat((s) => s.messages)
  const clearedAt = useChat((s) => s.clearedAt)
  return useMemo(() => visibleMessages(messages, clearedAt), [messages, clearedAt])
}

export function getVisibleMessages(): ChatEntry[] {
  const { messages, clearedAt } = useChat.getState()
  return visibleMessages(messages, clearedAt)
}
