import type { PresenceEntry } from '@codehop/shared'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { sendInvite } from '@/lib/invites'
import { useOnlinePeople } from '@/lib/useOnlinePeople'
import { useInvites, type SentInvite } from '@/store/invites'
import type { Person } from '@/store/peopleModel'
import { usePresence } from '@/store/presence'
import { useRoom } from '@/store/room'

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(t)
    }
  }, [active])
  return now
}

function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`
}

function presenceLabel(entry: PresenceEntry | undefined): string {
  if (entry?.joinable === true) return 'Hosting a room'
  return entry?.status === 'in-room' ? 'In a room' : 'Online'
}

function InviteRow({
  person,
  entry,
  sent,
  canInvite,
}: {
  person: Person
  entry: PresenceEntry | undefined
  sent: SentInvite | undefined
  canInvite: boolean
}) {
  const pending = sent?.status === 'pending'
  const now = useNow(pending)
  // A pending invite past its expiry is about to be reported as expired.
  const live = pending && (sent.expiresAt ?? 0) > now
  const note =
    !canInvite || sent === undefined || (pending && !live)
      ? presenceLabel(entry)
      : sent.status === 'pending'
        ? `Invited · ${countdown((sent.expiresAt ?? now) - now)}`
        : sent.status === 'accepted'
          ? 'Joined'
          : sent.status === 'declined'
            ? 'Declined'
            : 'No answer'

  return (
    <li className="flex items-center gap-2 px-5 py-1" data-testid="invite-row">
      <span className="bg-success mt-px size-2 shrink-0 rounded-full" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-fg-strong truncate">{person.name}</div>
        <div className="text-muted truncate text-xs" data-testid="invite-note">
          {note}
        </div>
      </div>
      {canInvite && (
        <Button
          variant="secondary"
          disabled={live}
          onClick={() => {
            sendInvite(person.publicId)
          }}
        >
          {sent === undefined || live ? 'Invite' : 'Invite again'}
        </Button>
      )}
    </li>
  )
}

/**
 * Your people who are online and not in this room. The host gets an Invite button on each;
 * members just see who is around (only the host can invite).
 */
export function OnlinePeopleList({ online, total }: { online: Person[]; total: number }) {
  const presence = usePresence((s) => s.byId)
  const sent = useInvites((s) => s.sent)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')

  if (total === 0) {
    return (
      <p className="text-muted px-5 py-1 text-xs">
        The hosts of rooms you join, and the people who join your rooms, show up here when
        they&apos;re online.
      </p>
    )
  }
  if (online.length === 0) {
    return <p className="text-muted px-5 py-1 text-xs">None of your people are online right now.</p>
  }
  return (
    <>
      <ul data-testid="online-people">
        {online.map((p) => (
          <InviteRow
            key={p.publicId}
            person={p}
            entry={presence[p.publicId]}
            sent={sent[p.publicId]}
            canInvite={isHost}
          />
        ))}
      </ul>
      {!isHost && <p className="text-muted px-5 py-1 text-[11px]">Only the host can invite.</p>}
    </>
  )
}

/** Host only, in the People panel: the same list, as "Invite your people". */
export function InviteSection() {
  const { online, total } = useOnlinePeople()
  if (total === 0) return null
  return (
    <section className="border-border mb-2 border-b pb-2" aria-label="Invite your people">
      <h3 className="text-fg-strong px-5 py-1 text-[11px] font-bold uppercase">
        Invite your people
      </h3>
      <OnlinePeopleList online={online} total={total} />
    </section>
  )
}
