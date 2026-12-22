import { colorForMember, fileQuoteText, messageExcerpt } from '@codehop/shared'
import { toast } from 'sonner'
import { revealMessage } from '@/lib/chat/chatActions'
import type { ChatEntry } from '@/store/chatModel'

/** The quoted message at the top of a reply; clicking it jumps to the original. */
export function ReplyQuote({
  target,
  you,
}: {
  target: ChatEntry | undefined
  you: string | undefined
}) {
  if (!target) {
    return (
      <div
        className="chat-quote text-muted mb-1 border-widget-border rounded-[4px] border-l-2 px-2 py-0.5 text-[12px] italic"
        data-testid="chat-reply-quote"
      >
        Original message is no longer in the chat
      </div>
    )
  }
  const color =
    target.authorId === you ? 'var(--vsc-button-bg)' : colorForMember(target.authorId).color
  const name = target.authorId === you ? 'You' : target.authorName
  return (
    <button
      type="button"
      onClick={() => {
        if (!revealMessage(target.id)) toast.info('That message is no longer in the chat.')
      }}
      title="Go to the original message"
      style={{ borderLeftColor: color }}
      className="chat-quote mb-1 flex w-full min-w-0 flex-col rounded-[4px] border-l-2 px-2 py-0.5 text-left text-[12px] leading-[1.45]"
      data-testid="chat-reply-quote"
    >
      <span className="truncate font-semibold" style={{ color }}>
        {name}
      </span>
      <span className="text-muted line-clamp-2 break-words">
        {target.deleted ? (
          <i>Message deleted</i>
        ) : (
          messageExcerpt(target.file ? fileQuoteText(target.file) : target.text)
        )}
      </span>
    </button>
  )
}
