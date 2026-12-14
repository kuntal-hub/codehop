import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { onlineCount } from '@/store/roomModel'
import { Composer } from './Composer'
import { MessageList } from './MessageList'
import { TypingIndicator } from './TypingIndicator'

function AutoCopyToggle() {
  const autoCopy = usePrefs((s) => s.autoCopy)
  const setAutoCopy = usePrefs((s) => s.setAutoCopy)
  return (
    <Tooltip
      content={autoCopy ? 'Auto-copy new messages: on' : 'Auto-copy new messages: off'}
      side="bottom"
    >
      <button
        type="button"
        aria-label="Auto-copy new messages"
        aria-pressed={autoCopy}
        data-testid="auto-copy-toggle"
        onClick={() => {
          setAutoCopy(!autoCopy)
        }}
        className={cn(
          'hover:bg-list-hover flex size-6 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:size-9',
          autoCopy ? 'text-fg-strong bg-list-active' : 'text-muted',
        )}
      >
        <Codicon name="copy" />
      </button>
    </Tooltip>
  )
}

function OnlineCount() {
  const online = useRoom((s) => onlineCount(s.members))
  if (online === 0) return null
  return (
    <span className="text-muted flex items-center gap-1.5 font-mono text-[11px]">
      <span className="bg-success size-1.5 rounded-full" aria-hidden />
      {online} online
    </span>
  )
}

/** Chat panel (VS Code secondary side bar style). */
export function ChatPanel() {
  return (
    <aside className="bg-sidebar flex h-full flex-col" aria-label="Chat">
      <div className="border-border flex h-[35px] shrink-0 items-center gap-3 border-b pr-2 pl-4">
        <span className="section-title">Chat</span>
        <OnlineCount />
        <div className="ml-auto">
          <AutoCopyToggle />
        </div>
      </div>
      <MessageList />
      <TypingIndicator />
      <Composer />
    </aside>
  )
}
