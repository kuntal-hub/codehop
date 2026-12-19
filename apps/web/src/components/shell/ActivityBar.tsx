import { useNavigate } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { installApp, useInstall } from '@/lib/install'
import { isMacPlatform, shortcutLabel } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import { useTerminal } from '@/store/terminal'
import { setLeaveConfirmOpen, setShareOpen, type SideView } from '@/store/ui'
import { useWorkspace } from '@/store/workspace'
import { ExportMenu } from './ExportMenu'

export type { SideView }

function ActivityButton({
  icon,
  label,
  active = false,
  onClick,
  testId,
  badge = 0,
}: {
  icon: string
  label: string
  active?: boolean
  onClick: () => void
  testId?: string
  /** Count shown on the icon (VS Code activity badge); hidden when 0. */
  badge?: number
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
        {badge > 0 && (
          <span
            className="bg-focus absolute right-1.5 bottom-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold text-white"
            data-testid={testId !== undefined ? `${testId}-badge` : undefined}
          >
            {badge}
          </span>
        )}
      </button>
    </Tooltip>
  )
}

export function ActivityBar({
  view,
  chatOpen,
  onSelectView,
  onToggleChat,
  terminalOpen,
  onToggleTerminal,
}: {
  view: SideView | null
  chatOpen: boolean
  onSelectView: (v: SideView) => void
  onToggleChat: () => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}) {
  const terminalCount = useTerminal((s) => s.groups.reduce((n, g) => n + g.panes.length, 0))
  const waitingCount = useRoom((s) => (s.info?.viewerRole === 'host' ? s.joinRequests.length : 0))
  const installed = useInstall((s) => s.installed)
  const solo = useWorkspace((s) => s.mode === 'solo')
  const navigate = useNavigate()

  return (
    <nav className="bg-activity flex w-12 shrink-0 flex-col justify-between" aria-label="Views">
      <div className="flex flex-col">
        <ActivityButton
          icon="files"
          label="Explorer (tabs)"
          testId="activity-explorer"
          active={view === 'explorer'}
          onClick={() => {
            onSelectView('explorer')
          }}
        />
        {!solo && (
          <>
            <ActivityButton
              icon="organization"
              label={waitingCount > 0 ? `People (${String(waitingCount)} waiting)` : 'People'}
              testId="activity-people"
              badge={waitingCount}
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
          </>
        )}
        <ActivityButton
          icon="terminal"
          label={`${terminalOpen ? 'Hide' : 'Show'} terminal (${shortcutLabel('toggleTerminal', isMacPlatform())})`}
          testId="activity-terminal"
          active={terminalOpen}
          badge={terminalCount > 1 ? terminalCount : 0}
          onClick={onToggleTerminal}
        />
        {/* Solo gets its own Share (as a room) later. */}
        {!solo && (
          <ActivityButton
            icon="live-share"
            label="Share (QR code and link)"
            testId="activity-share"
            onClick={() => {
              setShareOpen(true)
            }}
          />
        )}
        <ExportMenu />
      </div>
      <div className="flex flex-col">
        {!installed && (
          <ActivityButton
            icon="desktop-download"
            label="Install app (desktop or phone)"
            testId="activity-install"
            onClick={() => void installApp()}
          />
        )}
        {solo ? (
          <ActivityButton
            icon="close"
            label="Close"
            testId="activity-close-solo"
            onClick={() => {
              void navigate('/')
            }}
          />
        ) : (
          <ActivityButton
            icon="sign-out"
            label="Leave room"
            testId="activity-leave"
            onClick={() => {
              setLeaveConfirmOpen(true)
            }}
          />
        )}
        <ActivityButton
          icon="settings-gear"
          label="Settings"
          testId="activity-settings"
          active={view === 'settings'}
          onClick={() => {
            onSelectView('settings')
          }}
        />
      </div>
    </nav>
  )
}
