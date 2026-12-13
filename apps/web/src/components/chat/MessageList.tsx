import { useLayoutEffect, useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { useChat } from '@/store/chat'
import { startsGroup } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import { MessageItem } from './MessageItem'

const STICK_THRESHOLD_PX = 48

export function MessageList() {
  const messages = useChat((s) => s.messages)
  const you = useRoom((s) => s.info?.you)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')
  const scroller = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const [seenLastId, setSeenLastId] = useState<string | undefined>(undefined)

  const last = messages.at(-1)
  const lastId = last?.id

  // Keep pinned to the bottom when already there, or when we just sent something.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !last) return
    if (pinned || last.authorId === you) el.scrollTop = el.scrollHeight
  }, [lastId, last, you, messages.length, pinned])

  function onScroll() {
    const el = scroller.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX
    setPinned(atBottom)
    if (atBottom) setSeenLastId(lastId)
  }

  const hasUnseen = !pinned && lastId !== undefined && lastId !== seenLastId

  if (messages.length === 0) {
    return (
      <div className="text-muted flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs">
        <Codicon name="comment-discussion" className="text-2xl! opacity-50" />
        No messages yet. Say hi, or paste some code.
      </div>
    )
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="h-full overflow-y-auto pb-2"
        data-testid="chat-list"
        role="log"
        aria-live="polite"
      >
        <ul>
          {messages.map((m, i) => (
            <MessageItem
              key={m.id}
              message={m}
              showHeader={startsGroup(messages[i - 1], m)}
              isOwn={m.authorId === you && m.system !== true}
              canModerate={isHost}
            />
          ))}
        </ul>
      </div>
      {hasUnseen && (
        <button
          type="button"
          className="bg-button text-button-fg hover:bg-button-hover absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full px-3 py-1 text-xs shadow"
          onClick={() => {
            const el = scroller.current
            if (el) el.scrollTop = el.scrollHeight
          }}
        >
          <Codicon name="arrow-down" />
          New messages
        </button>
      )}
    </div>
  )
}
