import { colorForMember, formatRoomCode } from '@codehop/shared'
import { use } from 'react'
import { Avatar } from '@/components/chat/Avatar'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import { setShareOpen } from '@/store/ui'
import { Sheet, SheetRow } from './Sheet'
import { SheetClose } from './sheetClose'

function InviteRow() {
  const close = use(SheetClose)
  return (
    <SheetRow
      icon="live-share"
      onClick={() => {
        close(() => {
          setShareOpen(true)
        })
      }}
    >
      Invite people
    </SheetRow>
  )
}

/** Who is in the conversation, and the way to bring in someone else. */
export function PeopleSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const info = useRoom((s) => s.info)
  const members = useRoom((s) => s.members)
  if (!info) return null
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Room ${formatRoomCode(info.code)}`}
      testId="people-sheet"
    >
      <ul className="pb-1">
        {members.map((m) => (
          <li key={m.memberId} className="flex min-h-[52px] items-center gap-3 px-5">
            <Avatar
              name={m.name}
              color={colorForMember(m.memberId).color}
              className={cn('size-9 rounded-full text-[12px]', !m.online && 'grayscale')}
            />
            <span className="flex min-w-0 flex-col">
              <span className="text-fg-strong truncate text-[16px] leading-5">
                {m.name}
                {m.memberId === info.you && ' (you)'}
              </span>
              <span className="text-muted text-[13px] leading-[18px]">
                {m.online ? 'Online' : 'Offline'}
                {m.role === 'host' && ', host'}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <InviteRow />
    </Sheet>
  )
}
