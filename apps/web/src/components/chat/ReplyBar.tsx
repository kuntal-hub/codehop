import { Codicon } from '@/components/Codicon'

/** "Replying to Ben: …" above the input while a reply is being written. */
export function ReplyBar({
  name,
  color,
  excerpt,
  onJump,
  onCancel,
}: {
  name: string
  color: string
  excerpt: string
  onJump: () => void
  onCancel: () => void
}) {
  return (
    <div
      className="chat-quote mb-1.5 flex items-stretch gap-1 rounded-[4px] border-l-2 py-0.5 pr-0.5 pl-2 text-[12px]"
      style={{ borderLeftColor: color }}
      data-testid="chat-reply-bar"
    >
      <button
        type="button"
        onClick={onJump}
        title="Go to the message"
        className="flex min-w-0 flex-1 flex-col text-left leading-[1.45]"
      >
        <span className="text-muted flex items-center gap-1">
          <Codicon name="reply" className="text-[12px]!" />
          Replying to{' '}
          <span className="truncate font-semibold" style={{ color }}>
            {name}
          </span>
        </span>
        <span className="text-muted truncate">{excerpt}</span>
      </button>
      <button
        type="button"
        aria-label="Cancel reply"
        title="Cancel reply (Esc)"
        onClick={onCancel}
        className="text-muted hover:text-fg hover:bg-list-hover flex size-6 shrink-0 items-center justify-center self-center rounded-[3px] [@media(pointer:coarse)]:size-9"
      >
        <Codicon name="close" />
      </button>
    </div>
  )
}
