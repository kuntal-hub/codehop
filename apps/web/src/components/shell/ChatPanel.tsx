import { Codicon } from '@/components/Codicon'

/** Chat panel (secondary side bar). Messaging arrives in phase 2. */
export function ChatPanel() {
  return (
    <aside className="bg-sidebar flex h-full flex-col" aria-label="Chat">
      <div className="section-title flex h-[35px] shrink-0 items-center px-4">Chat</div>
      <div className="text-muted flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs">
        <Codicon name="comment-discussion" className="text-2xl! opacity-50" />
        No messages yet.
      </div>
      <div className="border-border border-t p-2">
        <textarea
          disabled
          rows={2}
          placeholder="Message…"
          className="bg-input text-input-fg border-input-border placeholder:text-placeholder w-full resize-none rounded-[2px] border px-2 py-1 text-[13px] outline-none disabled:opacity-60"
        />
      </div>
    </aside>
  )
}
