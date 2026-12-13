import { formatRoomCode } from '@codeshare/shared'
import { Codicon } from '@/components/Codicon'
import { copyWithToast } from '@/lib/clipboard'
import { useRoom } from '@/store/room'
import { onlineCount } from '@/store/roomModel'
import { StatusBar, StatusItem } from './StatusBar'

export function RoomStatusBar() {
  const info = useRoom((s) => s.info)
  const members = useRoom((s) => s.members)
  if (!info) return <StatusBar />
  return (
    <StatusBar
      left={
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
      }
    />
  )
}
