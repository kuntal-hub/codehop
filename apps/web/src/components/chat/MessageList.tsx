import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { isMacPlatform } from '@/lib/shortcuts'
import { useChat } from '@/store/chat'
import { startsGroup, type ChatEntry } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import { MessageItem } from './MessageItem'

const STICK_THRESHOLD_PX = 48

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getFullYear())}-${String(d.getMonth())}-${String(d.getDate())}`
}

function dayLabel(ts: number): string {
  const key = dayKey(ts)
  const now = Date.now()
  if (key === dayKey(now)) return 'Today'
  if (key === dayKey(now - 86_400_000)) return 'Yesterday'
  return new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

function startsDay(prev: ChatEntry | undefined, cur: ChatEntry): boolean {
  return !prev || dayKey(prev.createdAt) !== dayKey(cur.createdAt)
}

function DayDivider({ ts }: { ts: number }) {
  return (
    <li role="separator" className="flex items-center gap-2 px-3 pt-3 pb-1">
      <span className="bg-border h-px flex-1" aria-hidden />
      <span className="text-muted font-mono text-[10px] tracking-wider uppercase">
        {dayLabel(ts)}
      </span>
      <span className="bg-border h-px flex-1" aria-hidden />
    </li>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="border-widget-border bg-editor text-muted flex size-11 items-center justify-center rounded-[6px] border">
        <Codicon name="comment-discussion" className="text-xl!" />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-fg-strong text-[13px] font-semibold">No messages yet</span>
        <span className="text-muted max-w-[220px] text-xs leading-relaxed">
          Say hi, or paste some code. It gets highlighted automatically.
        </span>
      </div>
      <span className="text-muted flex items-center gap-1 text-[11px] [@media(pointer:coarse)]:hidden">
        <span className="kbd">{isMacPlatform() ? '⌘' : 'Ctrl'}</span>
        <span className="kbd">K</span>
        <span className="ml-1">to focus chat</span>
      </span>
    </div>
  )
}

export function MessageList() {
  const messages = useChat((s) => s.messages)
  const you = useRoom((s) => s.info?.you)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')
  const scroller = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const [seenLastId, setSeenLastId] = useState<string | undefined>(undefined)
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages])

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

  if (messages.length === 0) return <EmptyState />

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="h-full overflow-x-hidden overflow-y-auto pb-3"
        data-testid="chat-list"
        role="log"
        aria-live="polite"
      >
        <ul>
          {messages.map((m, i) => {
            const prev = messages[i - 1]
            const newDay = startsDay(prev, m)
            return (
              <Fragment key={m.id}>
                {newDay && <DayDivider ts={m.createdAt} />}
                <MessageItem
                  message={m}
                  showHeader={newDay || startsGroup(prev, m)}
                  isOwn={m.authorId === you && m.system !== true}
                  canModerate={isHost}
                  replyTarget={m.replyTo === undefined ? undefined : byId.get(m.replyTo)}
                  you={you}
                />
              </Fragment>
            )
          })}
        </ul>
      </div>
      {hasUnseen && (
        <button
          type="button"
          className="bg-button text-button-fg hover:bg-button-hover absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-xs shadow-lg"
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
