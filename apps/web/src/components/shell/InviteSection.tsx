import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { sendInvite } from '@/lib/invites'
import { useInvites, type SentInvite } from '@/store/invites'
import { usePeople } from '@/store/people'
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

function InviteRow({ person, sent }: { person: Person; sent: SentInvite | undefined }) {
  const pending = sent?.status === 'pending'
  const now = useNow(pending)
  // A pending invite past its expiry is about to be reported as expired.
  const live = pending && (sent.expiresAt ?? 0) > now
  const note =
    sent === undefined || (pending && !live)
      ? null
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
        {note !== null && (
          <div className="text-muted truncate text-xs" data-testid="invite-note">
            {note}
          </div>
        )}
      </div>
      <Button
        variant="secondary"
        disabled={live}
        onClick={() => {
          sendInvite(person.publicId)
        }}
      >
        {sent === undefined || live ? 'Invite' : 'Invite again'}
      </Button>
    </li>
  )
}

/** Host only: your people who are online and not here yet, with an Invite button each. */
export function InviteSection() {
  const people = usePeople((s) => s.people)
  const presence = usePresence((s) => s.byId)
  const members = useRoom((s) => s.members)
  const sent = useInvites((s) => s.sent)

  if (people.length === 0) return null
  const here = new Set(members.filter((m) => m.online).map((m) => m.publicId))
  const candidates = people.filter((p) => {
    const status = presence[p.publicId]?.status
    return (status === 'online' || status === 'in-room') && !here.has(p.publicId)
  })

  return (
    <section className="border-border mb-2 border-b pb-2" aria-label="Invite your people">
      <h3 className="text-fg-strong px-5 py-1 text-[11px] font-bold uppercase">
        Invite your people
      </h3>
      {candidates.length === 0 ? (
        <p className="text-muted px-5 pb-1 text-xs">None of your people are online right now.</p>
      ) : (
        <ul>
          {candidates.map((p) => (
            <InviteRow key={p.publicId} person={p} sent={sent[p.publicId]} />
          ))}
        </ul>
      )}
    </section>
  )
}
