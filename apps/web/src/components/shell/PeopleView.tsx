import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import type { MemberInfo } from '@/store/roomModel'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function MemberRow({ member, compact = false }: { member: MemberInfo; compact?: boolean }) {
  const you = useRoom((s) => s.info?.you)
  const isHostViewer = useRoom((s) => s.info?.viewerRole === 'host')
  const isYou = member.memberId === you

  return (
    <li
      className="hover:bg-list-hover flex min-h-[22px] items-start gap-2 px-5 py-1"
      data-testid="member-row"
    >
      <span
        className={cn(
          'mt-[5px] size-2 shrink-0 rounded-full',
          member.online ? 'bg-success' : 'border-muted border',
        )}
        aria-label={member.online ? 'online' : 'offline'}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="text-fg-strong truncate" data-testid="member-name">
            {member.name}
          </span>
          {isYou && <span className="text-muted text-xs">(you)</span>}
          {member.role === 'host' && (
            <span className="bg-badge text-badge-fg rounded-full px-1.5 text-[10px] leading-4">
              host
            </span>
          )}
        </div>
        {!compact && (
          <>
            <div className="text-muted truncate text-xs">{member.deviceLabel}</div>
            <div className="text-muted truncate text-xs">
              joined {formatTime(member.joinedAt)}
              {!member.online && ` · last seen ${formatTime(member.lastSeen)}`}
            </div>
          </>
        )}
        {!compact && isHostViewer && member.ip !== undefined && (
          <div className="text-muted truncate font-mono text-[11px]" data-testid="member-ip">
            {member.ip}
          </div>
        )}
      </div>
    </li>
  )
}

export function PeopleView() {
  const members = useRoom((s) => s.members)
  const max = useRoom((s) => s.info?.settings.maxParticipants)
  const online = members.filter((m) => m.online).length
  return (
    <div>
      <p className="text-muted px-5 pb-2 text-xs">
        {online} online{max !== undefined ? ` · max ${String(max)}` : ''}
      </p>
      <ul>
        {members.map((m) => (
          <MemberRow key={m.memberId} member={m} />
        ))}
      </ul>
    </div>
  )
}
