import { colorForMember, formatRoomCode } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { Avatar } from '@/components/chat/Avatar'
import { useTypingText } from '@/components/chat/useTypingText'
import { exitChatMode } from '@/lib/chatMode'
import { cn } from '@/lib/utils'
import { useConnection } from '@/store/connection'
import { useRoom } from '@/store/room'
import { onlineCount } from '@/store/roomModel'

const MAX_FACES = 3

/** Who you are talking to and what they are doing now; tapping it lists everyone. */
export function ChatModeHeader({ onOpenPeople }: { onOpenPeople: () => void }) {
  const info = useRoom((s) => s.info)
  const members = useRoom((s) => s.members)
  const connected = useConnection((s) => s.status === 'connected')
  const typing = useTypingText()
  const others = members.filter((m) => m.memberId !== info?.you)
  // People who are here come first.
  const faces = [...others].sort((a, b) => Number(b.online) - Number(a.online)).slice(0, MAX_FACES)
  const online = onlineCount(members)

  const title =
    others.length > 0
      ? others.map((m) => m.name).join(', ')
      : `Room ${info ? formatRoomCode(info.code) : ''}`
  const status = !connected
    ? 'Reconnecting…'
    : typing !== ''
      ? typing
      : online <= 1
        ? 'Only you are here'
        : `${String(online)} online`

  return (
    <header className="border-border bg-sidebar flex shrink-0 items-center gap-1 border-b pt-[env(safe-area-inset-top)] pr-2">
      <button
        type="button"
        onClick={onOpenPeople}
        data-testid="chat-mode-people"
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 pl-3 text-left"
      >
        <span className="flex shrink-0" aria-hidden>
          {faces.length > 0 ? (
            faces.map((m, i) => (
              <Avatar
                key={m.memberId}
                name={m.name}
                color={colorForMember(m.memberId).color}
                className={cn(
                  'ring-sidebar size-9 rounded-full text-[12px] ring-2',
                  i > 0 && '-ml-4',
                  !m.online && 'grayscale',
                )}
              />
            ))
          ) : (
            <span className="bg-button text-button-fg flex size-9 items-center justify-center rounded-full">
              <Codicon name="comment-discussion" />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-fg-strong truncate text-[16px] leading-5 font-semibold">
            {title}
          </span>
          <span
            className={cn(
              'truncate text-[13px] leading-[18px]',
              !connected ? 'text-warning' : typing !== '' ? 'text-link' : 'text-muted',
            )}
            aria-live="polite"
            data-testid="chat-mode-status"
          >
            {status}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Exit chat mode"
        data-testid="exit-chat-mode"
        onClick={() => {
          exitChatMode()
        }}
        className="text-link active:bg-list-hover flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium"
      >
        <Codicon name="screen-normal" />
        Exit
      </button>
    </header>
  )
}
