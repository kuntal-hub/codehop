import { useMemo } from 'react'
import { Codicon } from '@/components/Codicon'
import { dayLabel, startsDay } from '@/components/chat/format'
import { useReadReceipts } from '@/components/chat/useReadReceipts'
import { useStickToBottom } from '@/components/chat/useStickToBottom'
import { useChat, useVisibleMessages } from '@/store/chat'
import { startsGroup, type ChatEntry } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import { setShareOpen } from '@/store/ui'
import { ChatModeMessage } from './ChatModeMessage'
import { TypingBubble } from './TypingBubble'

function EmptyState() {
  const alone = useRoom((s) => s.members.length <= 1)
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-8 text-center">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-fg-strong text-[17px] font-semibold">
          {alone ? 'Nobody else is here yet' : 'No messages yet'}
        </h2>
        <p className="text-muted text-[15px] leading-relaxed">
          {alone
            ? 'Share the room, and messages will show up here.'
            : 'Write the first one below. Swipe a message right to reply to it, or touch and hold it for more.'}
        </p>
      </div>
      {alone && (
        <button
          type="button"
          onClick={() => {
            setShareOpen(true)
          }}
          className="bg-button text-button-fg min-h-11 rounded-full px-5 text-[15px] font-medium"
        >
          Invite people
        </button>
      )}
    </div>
  )
}

/** The conversation, one section per day so each day's label sticks only over its own messages. */
export function ChatModeList({ onMenu }: { onMenu: (messageId: string) => void }) {
  const messages = useVisibleMessages()
  const all = useChat((s) => s.messages)
  const you = useRoom((s) => s.info?.you)
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all])
  const { scroller, pinned, unseen, onScroll, toBottom } = useStickToBottom(messages, you)
  useReadReceipts(messages, pinned)

  const days = useMemo(() => {
    const out: ChatEntry[][] = []
    messages.forEach((m, i) => {
      if (startsDay(messages[i - 1], m)) out.push([])
      out.at(-1)?.push(m)
    })
    return out
  }, [messages])

  if (messages.length === 0) {
    return (
      <>
        <EmptyState />
        <div className="shrink-0 pb-2">
          <TypingBubble />
        </div>
      </>
    )
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="h-full overflow-x-hidden overflow-y-auto overscroll-contain"
        data-testid="chat-list"
        role="log"
        aria-live="polite"
        aria-label="Messages"
      >
        <div className="pb-2">
          {days.map((day) => (
            <section key={day[0]?.id}>
              <h2 className="pointer-events-none sticky top-2 z-10 flex justify-center pt-3 pb-1">
                <span className="bg-sidebar text-muted rounded-full px-3 py-1 text-[12px] font-medium shadow-sm">
                  {dayLabel(day[0]?.createdAt ?? 0)}
                </span>
              </h2>
              <ul>
                {day.map((m, i) => {
                  const next = day[i + 1]
                  return (
                    <ChatModeMessage
                      key={m.id}
                      message={m}
                      first={startsGroup(day[i - 1], m)}
                      last={!next || startsGroup(m, next)}
                      isOwn={m.authorId === you && m.system !== true}
                      replyTarget={m.replyTo === undefined ? undefined : byId.get(m.replyTo)}
                      you={you}
                      onMenu={onMenu}
                    />
                  )
                })}
              </ul>
            </section>
          ))}
          <TypingBubble />
        </div>
      </div>
      {!pinned && (
        <button
          type="button"
          aria-label={
            unseen > 0
              ? `Go to the newest message, ${String(unseen)} new`
              : 'Go to the newest message'
          }
          data-testid="chat-mode-to-bottom"
          onClick={toBottom}
          className="bg-widget text-fg border-widget-border absolute right-3 bottom-3 flex size-11 items-center justify-center rounded-full border shadow-lg"
        >
          <Codicon name="chevron-down" className="text-[20px]!" />
          {unseen > 0 && (
            <span className="bg-button text-button-fg absolute -top-2 flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold">
              {unseen > 99 ? '99+' : unseen}
            </span>
          )}
        </button>
      )}
    </div>
  )
}
