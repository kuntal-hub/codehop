import { colorForMember } from '@codehop/shared'
import { memo } from 'react'
import { Codicon } from '@/components/Codicon'
import { Avatar } from '@/components/chat/Avatar'
import { FileCard } from '@/components/chat/FileCard'
import { formatTime } from '@/components/chat/format'
import { Markdown } from '@/components/chat/Markdown'
import { ReplyQuote } from '@/components/chat/ReplyQuote'
import { startReply } from '@/lib/chat/chatActions'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useMessageGestures } from './useMessageGestures'

/** Time, "edited", and for your own messages whether the room has it yet. */
function Meta({ message, isOwn }: { message: ChatEntry; isOwn: boolean }) {
  return (
    <span className="text-muted mb-[-2px] ml-auto flex shrink-0 items-center gap-1 text-[11px] leading-4 select-none">
      {message.editedAt !== undefined && <span data-testid="chat-edited">edited</span>}
      {formatTime(message.createdAt)}
      {isOwn &&
        (message.pending ? (
          <span role="img" aria-label="Waiting to send" data-testid="chat-pending" className="flex">
            <Codicon name="watch" className="text-[12px]!" />
          </span>
        ) : (
          <span role="img" aria-label="Sent" className="flex">
            <Codicon name="check" className="text-[12px]!" />
          </span>
        ))}
    </span>
  )
}

export const ChatModeMessage = memo(function ChatModeMessage({
  message,
  first,
  last,
  isOwn,
  replyTarget,
  you,
  onMenu,
}: {
  message: ChatEntry
  /** First and last of a run of messages by the same person. */
  first: boolean
  last: boolean
  isOwn: boolean
  replyTarget: ChatEntry | undefined
  you: string | undefined
  onMenu: (messageId: string) => void
}) {
  const deleted = message.deleted === true
  const openMenu = () => {
    if (!deleted) onMenu(message.id)
  }
  const { content, hint, handlers } = useMessageGestures({
    onReply:
      deleted || message.pending === true
        ? null
        : () => {
            startReply(message.id)
          },
    onMenu: openMenu,
  })

  if (message.system) {
    return (
      <li className="text-muted px-8 py-2 text-center text-[13px]" data-message-id={message.id}>
        <span data-testid="chat-system">{message.text}</span>
      </li>
    )
  }

  const color = colorForMember(message.authorId).color
  return (
    <li
      className={cn('cm-message relative px-2', first ? 'pt-2.5' : 'pt-[3px]')}
      data-testid="chat-message"
      data-message-id={message.id}
      data-own={isOwn ? 'true' : undefined}
      {...handlers}
    >
      <span
        ref={hint}
        aria-hidden
        className="bg-button text-button-fg absolute top-1/2 left-3 -mt-4 flex size-8 items-center justify-center rounded-full opacity-0"
      >
        <Codicon name="reply" />
      </span>
      <div ref={content} className={cn('relative flex items-end gap-2', isOwn && 'justify-end')}>
        {!isOwn && (
          <span className="w-7 shrink-0">
            {last && (
              <Avatar
                name={message.authorName}
                color={color}
                className="size-7 rounded-full text-[10px]"
              />
            )}
          </span>
        )}
        <div
          className={cn(
            'cm-bubble text-fg flex max-w-[82%] min-w-0 flex-col px-3 py-1.5 text-[15px] leading-[1.4]',
            isOwn && 'cm-bubble-own',
            last && 'cm-bubble-last',
            message.pending && 'opacity-75',
          )}
        >
          {!isOwn && first && (
            <span
              className="truncate text-[13px] leading-[1.5] font-semibold"
              style={{ color }}
              data-testid="chat-author"
            >
              {message.authorName}
            </span>
          )}
          {deleted ? (
            <span className="text-muted italic" data-testid="chat-deleted">
              Message deleted
            </span>
          ) : (
            <>
              {message.replyTo !== undefined && <ReplyQuote target={replyTarget} you={you} />}
              {/* A short message shares its line with the time; a longer one pushes it below. */}
              <div className="flex min-w-0 flex-wrap items-end gap-x-2.5">
                {message.file ? (
                  <FileCard message={message} isOwn={isOwn} />
                ) : (
                  <div className="max-w-full min-w-0" data-testid="chat-text">
                    <Markdown text={message.text} />
                  </div>
                )}
                <Meta message={message} isOwn={isOwn} />
              </div>
            </>
          )}
        </div>
      </div>
      {!deleted && (
        // Keyboards and screen readers can't swipe or hold.
        <button
          type="button"
          onClick={openMenu}
          className="bg-widget text-fg border-widget-border sr-only top-1 right-2 z-10 rounded-full border px-3 py-1 text-[13px] focus:not-sr-only focus:absolute"
        >
          Message actions
        </button>
      )}
    </li>
  )
})
