import { TAB_LANGUAGES, formatRoomCode } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { LanguageMenu } from '@/components/editor/LanguageMenu'
import { copyWithToast } from '@/lib/clipboard'
import { isMacPlatform, shortcutLabel } from '@/lib/shortcuts'
import { useRoom } from '@/store/room'
import { onlineCount } from '@/store/roomModel'
import { useTabs } from '@/store/tabs'
import { shell, useUi } from '@/store/ui'
import { useWorkspace } from '@/store/workspace'
import { StatusBar, StatusItem } from './StatusBar'

export function RoomStatusBar() {
  const info = useRoom((s) => s.info)
  const terminalOpen = useUi((s) => s.terminalOpen)
  const members = useRoom((s) => s.members)
  const active = useTabs((s) => s.tabs.find((t) => t.id === s.activeId))
  const solo = useWorkspace((s) => s.mode === 'solo')
  if (!info && !solo) return <StatusBar />
  // No locks when working alone.
  const lockOwner =
    solo || !info || active?.lockedBy === undefined
      ? null
      : active.lockedBy === info.you
        ? 'you'
        : (members.find((m) => m.memberId === active.lockedBy)?.name ?? 'someone')
  return (
    <StatusBar
      showConnection={!solo}
      left={
        solo ? (
          <StatusItem tooltip="Kept in this browser" disabled data-testid="status-solo">
            <Codicon name="device-desktop" />
            Solo · saved on this device
          </StatusItem>
        ) : (
          info && (
            <>
              <StatusItem
                tooltip="Copy room code"
                data-testid="status-room-code"
                onClick={() => {
                  void copyWithToast(formatRoomCode(info.code), 'Room code copied')
                }}
              >
                <Codicon name="key" />
                <span className="font-mono">{formatRoomCode(info.code)}</span>
              </StatusItem>
              <StatusItem tooltip="People online / max" disabled data-testid="status-members">
                <Codicon name="person" />
                {onlineCount(members)}/{info.settings.maxParticipants}
              </StatusItem>
              {info.viewerRole === 'host' && (
                <StatusItem tooltip="You are the host" disabled>
                  <Codicon name="star-full" />
                  Host
                </StatusItem>
              )}
            </>
          )
        )
      }
      right={
        <>
          <StatusItem
            tooltip={`${terminalOpen ? 'Hide' : 'Show'} terminal (${shortcutLabel('toggleTerminal', isMacPlatform())})`}
            aria-label="Toggle terminal"
            aria-pressed={terminalOpen}
            data-testid="status-terminal"
            onClick={() => {
              shell.toggleTerminal(!terminalOpen)
            }}
          >
            <Codicon name="terminal" />
          </StatusItem>
          {active && (
            <>
              {lockOwner !== null && (
                <StatusItem tooltip="This tab is locked" disabled data-testid="status-lock">
                  <Codicon name="lock" />
                  Locked by {lockOwner}
                </StatusItem>
              )}
              <LanguageMenu
                tab={active}
                side="top"
                trigger={
                  <StatusItem title="Change language" data-testid="status-language">
                    {TAB_LANGUAGES[active.language].label}
                  </StatusItem>
                }
              />
            </>
          )}
        </>
      }
    />
  )
}
