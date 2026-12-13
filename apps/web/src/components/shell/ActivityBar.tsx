import { useNavigate } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { copyWithToast } from '@/lib/clipboard'
import { roomLink } from '@/lib/config'
import { leaveRoom } from '@/lib/session'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'

export type SideView = 'explorer' | 'people' | 'settings'

function ActivityButton({
  icon,
  label,
  active = false,
  onClick,
  testId,
}: {
  icon: string
  label: string
  active?: boolean
  onClick: () => void
  testId?: string
}) {
  return (
    <Tooltip content={label} side="right">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        data-testid={testId}
        onClick={onClick}
        className={cn(
          'relative flex h-12 w-12 items-center justify-center text-[24px]',
          active ? 'text-activity-fg' : 'text-activity-inactive hover:text-activity-fg',
        )}
      >
        {active && <span className="bg-activity-fg absolute inset-y-0 left-0 w-0.5" aria-hidden />}
        <Codicon name={icon} className="text-[24px]!" />
      </button>
    </Tooltip>
  )
}

export function ActivityBar({
  view,
  chatOpen,
  onSelectView,
  onToggleChat,
}: {
  view: SideView | null
  chatOpen: boolean
  onSelectView: (v: SideView) => void
  onToggleChat: () => void
}) {
  const navigate = useNavigate()
  const code = useRoom((s) => s.info?.code)

  return (
    <nav className="bg-activity flex w-12 shrink-0 flex-col justify-between" aria-label="Views">
      <div className="flex flex-col">
        <ActivityButton
          icon="files"
          label="Explorer (tabs)"
          active={view === 'explorer'}
          onClick={() => {
            onSelectView('explorer')
          }}
        />
        <ActivityButton
          icon="organization"
          label="People"
          testId="activity-people"
          active={view === 'people'}
          onClick={() => {
            onSelectView('people')
          }}
        />
        <ActivityButton
          icon="comment-discussion"
          label={chatOpen ? 'Hide chat' : 'Show chat'}
          active={chatOpen}
          onClick={onToggleChat}
        />
        <ActivityButton
          icon="live-share"
          label="Copy room link"
          onClick={() => {
            if (code !== undefined) void copyWithToast(roomLink(code), 'Room link copied')
          }}
        />
      </div>
      <div className="flex flex-col">
        <ActivityButton
          icon="sign-out"
          label="Leave room"
          onClick={() => {
            leaveRoom()
            void navigate('/')
          }}
        />
        <ActivityButton
          icon="settings-gear"
          label="Settings"
          active={view === 'settings'}
          onClick={() => {
            onSelectView('settings')
          }}
        />
      </div>
    </nav>
  )
}
