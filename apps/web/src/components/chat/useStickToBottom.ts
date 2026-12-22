import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatEntry } from '@/store/chatModel'

const STICK_THRESHOLD_PX = 48

/**
 * Keeps a message list at its newest message while the reader is there (also when the keyboard
 * opens or a code block grows), leaves it alone once they scroll up, and counts what they miss.
 */
export function useStickToBottom(messages: ChatEntry[], you: string | undefined) {
  const scroller = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const last = messages.at(-1)
  const lastId = last?.id
  const [seenId, setSeenId] = useState(lastId)
  if (pinned && seenId !== lastId) setSeenId(lastId)

  // Go down when already there, or when we just sent something.
  const newest = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const el = scroller.current
    const justSent = last !== undefined && last.id !== newest.current && last.authorId === you
    newest.current = last?.id
    if (el && (pinned || justSent)) el.scrollTop = el.scrollHeight
  }, [last, you, messages.length, pinned])

  const pinnedNow = useRef(pinned)
  useEffect(() => {
    pinnedNow.current = pinned
  }, [pinned])
  const shown = messages.length > 0
  useEffect(() => {
    const el = scroller.current
    if (!shown || !el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (pinnedNow.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      observer.disconnect()
    }
  }, [shown])

  let unseen = 0
  if (!pinned) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (!m || m.id === seenId) break
      if (m.authorId !== you) unseen++
    }
  }

  return {
    scroller,
    /** The newest message is in view. */
    pinned,
    /** Messages from others below what the reader has seen. */
    unseen,
    onScroll: () => {
      const el = scroller.current
      if (el) setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX)
    },
    toBottom: () => {
      const el = scroller.current
      if (el) el.scrollTop = el.scrollHeight
    },
  }
}
