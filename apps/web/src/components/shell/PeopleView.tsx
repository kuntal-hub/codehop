import type { JoinRequestView } from '@codeshare/shared'
import { useEffect, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { approveRequest, denyRequest, makeHost, removeMember } from '@/lib/admin'
import { InviteSection } from './InviteSection'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import type { MemberInfo } from '@/store/roomModel'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

type PendingAction = 'host' | 'remove' | 'block' | null

/** Host-only menu: make host, remove, remove and block the network. */
function MemberActions({ member }: { member: MemberInfo }) {
  const [pending, setPending] = useState<PendingAction>(null)
  const close = (open: boolean) => {
    if (!open) setPending(null)
  }
  return (
    <>
      <Menu
        trigger={
          <button
            type="button"
            aria-label={`Actions for ${member.name}`}
            data-testid="member-actions"
            className="text-muted hover:text-fg hover:bg-list-hover flex size-6 shrink-0 items-center justify-center rounded-[3px] opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
          >
            <Codicon name="ellipsis" />
          </button>
        }
      >
        <MenuItem
          icon="star-empty"
          disabled={!member.online}
          onSelect={() => {
            setPending('host')
          }}
        >
          {member.online ? 'Make host' : 'Make host (offline)'}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon="person"
          onSelect={() => {
            setPending('remove')
          }}
        >
          Remove…
        </MenuItem>
        <MenuItem
          icon="circle-slash"
          onSelect={() => {
            setPending('block')
          }}
        >
          Remove & block network…
        </MenuItem>
      </Menu>
      <ConfirmDialog
        open={pending === 'host'}
        onOpenChange={close}
        title={`Make ${member.name} the host?`}
        description="They get the host controls, and you become a regular member. Only they can give the role back."
        confirmLabel="Make host"
        onConfirm={() => {
          makeHost(member.memberId)
        }}
      />
      <ConfirmDialog
        open={pending === 'remove'}
        onOpenChange={close}
        title={`Remove ${member.name}?`}
        description="They're disconnected right away and can't rejoin this room from this device. Their tabs stay."
        confirmLabel="Remove"
        onConfirm={() => {
          removeMember(member.memberId, false)
        }}
      />
      <ConfirmDialog
        open={pending === 'block'}
        onOpenChange={close}
        title={`Remove ${member.name} and block their network?`}
        description={
          <>
            Nobody new can join from <span className="font-mono">{member.ip ?? 'their IP'}</span>{' '}
            while this room exists. People already in the room stay.{' '}
            <strong>This also blocks anyone else on the same network</strong>, such as shared Wi-Fi
            at a school or office.
          </>
        }
        confirmLabel="Remove & block"
        onConfirm={() => {
          removeMember(member.memberId, true)
        }}
      />
    </>
  )
}

export function MemberRow({ member, compact = false }: { member: MemberInfo; compact?: boolean }) {
  const you = useRoom((s) => s.info?.you)
  const isHostViewer = useRoom((s) => s.info?.viewerRole === 'host')
  const isYou = member.memberId === you

  return (
    <li
      className="group hover:bg-list-hover flex min-h-[22px] items-start gap-2 px-5 py-1"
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
      {!compact && isHostViewer && !isYou && <MemberActions member={member} />}
    </li>
  )
}

function useSecondsLeft(until: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(t)
    }
  }, [])
  return Math.max(0, Math.ceil((until - now) / 1000))
}

function JoinRequestRow({ request }: { request: JoinRequestView }) {
  const left = useSecondsLeft(request.expiresAt)
  const mm = Math.floor(left / 60)
  const ss = String(left % 60).padStart(2, '0')
  return (
    <li className="flex flex-col gap-1.5 px-5 py-1.5" data-testid="join-request">
      <div className="min-w-0">
        <div className="text-fg-strong truncate">{request.name}</div>
        <div className="text-muted truncate text-xs">{request.deviceLabel}</div>
        <div className="text-muted flex justify-between gap-2 text-[11px]">
          <span className="truncate font-mono">{request.ip}</span>
          <span title="Time left before the request expires">
            {mm}:{ss}
          </span>
        </div>
      </div>
      <div className="flex gap-1.5">
        <Button
          className="flex-1"
          onClick={() => {
            approveRequest(request.requestId)
          }}
        >
          Approve
        </Button>
        <Button
          variant="secondary"
          className="flex-1"
          onClick={() => {
            denyRequest(request.requestId)
          }}
        >
          Deny
        </Button>
      </div>
    </li>
  )
}

export function PeopleView() {
  const members = useRoom((s) => s.members)
  const max = useRoom((s) => s.info?.settings.maxParticipants)
  const isHostViewer = useRoom((s) => s.info?.viewerRole === 'host')
  const requests = useRoom((s) => s.joinRequests)
  const online = members.filter((m) => m.online).length
  return (
    <div className="pb-4">
      {isHostViewer && requests.length > 0 && (
        <section className="border-border mb-2 border-b pb-2" aria-label="Waiting to join">
          <h3 className="text-fg-strong px-5 py-1 text-[11px] font-bold uppercase">
            Waiting to join ({requests.length})
          </h3>
          <ul>
            {requests.map((r) => (
              <JoinRequestRow key={r.requestId} request={r} />
            ))}
          </ul>
        </section>
      )}
      {isHostViewer && <InviteSection />}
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
