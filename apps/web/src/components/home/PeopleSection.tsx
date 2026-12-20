import type { PresenceEntry, PresenceStatus } from '@codehop/shared'
import { useMemo, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import {
  blockPersonById,
  forgetEveryone,
  forgetPerson,
  unblockPersonById,
  usePeople,
} from '@/store/people'
import { lastTogetherLabel, type Person } from '@/store/peopleModel'
import { usePrefs } from '@/store/prefs'
import { usePresence } from '@/store/presence'
import { joinPerson } from '@/lib/invites'
import { cn } from '@/lib/utils'

const STATUS_LABEL: Record<PresenceStatus, string> = {
  online: 'Online',
  'in-room': 'In a room',
  offline: 'Offline',
}

/** Status dot; `undefined` = not known yet (not connected). */
function StatusDot({ status }: { status: PresenceStatus | undefined }) {
  return (
    <span
      className={cn(
        'size-2 shrink-0 rounded-full',
        status === 'online' || status === 'in-room'
          ? 'bg-success'
          : status === 'offline'
            ? 'border-muted border'
            : 'bg-muted/40',
      )}
      aria-hidden
    />
  )
}

function relationLabel(p: Person): string {
  if (p.hostedMe && p.joinedMine) return 'You’ve hosted each other'
  return p.hostedMe ? 'Hosted a room you joined' : 'Joined your room'
}

function PersonRow({
  person,
  entry,
  onJoin,
}: {
  person: Person
  entry: PresenceEntry | undefined
  onJoin: () => void
}) {
  const status = entry?.status
  const joinable = entry?.joinable === true
  return (
    <li
      className="group hover:bg-list-hover flex items-center gap-2 rounded-[3px] px-2 py-1"
      data-testid="person-row"
    >
      <StatusDot status={status} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-fg-strong truncate" data-testid="person-name">
            {person.name}
          </span>
          {status !== undefined && (
            <span
              className={cn('shrink-0 text-xs', status === 'offline' ? 'text-muted' : 'text-fg')}
              data-testid="person-status"
            >
              {joinable ? 'Hosting a room' : STATUS_LABEL[status]}
            </span>
          )}
        </div>
        <div className="text-muted truncate text-xs">
          {relationLabel(person)} · {lastTogetherLabel(person.lastTogether)}
        </div>
      </div>
      {joinable && (
        <Button title={`Join ${person.name}’s room (they may need to let you in)`} onClick={onJoin}>
          Join
        </Button>
      )}
      <Menu
        trigger={
          <button
            type="button"
            aria-label={`Actions for ${person.name}`}
            className="text-muted hover:text-fg hover:bg-list-hover flex size-6 shrink-0 items-center justify-center rounded-[3px] opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
          >
            <Codicon name="ellipsis" />
          </button>
        }
      >
        <MenuItem
          icon="trash"
          onSelect={() => {
            forgetPerson(person.publicId)
          }}
        >
          Forget
        </MenuItem>
        <MenuItem
          icon="circle-slash"
          onSelect={() => {
            blockPersonById(person.publicId, person.name)
          }}
        >
          Block
        </MenuItem>
      </Menu>
    </li>
  )
}

/**
 * "Your people" on the home page: who you met in rooms, kept in this browser only.
 * `beforeJoin` checks that a name is set before joining someone's room.
 */
export function PeopleSection({ beforeJoin }: { beforeJoin: () => boolean }) {
  const people = usePeople((s) => s.people)
  const blocked = usePeople((s) => s.blocked)
  const presence = usePresence((s) => s.byId)
  const appearOffline = usePrefs((s) => s.appearOffline)
  const setAppearOffline = usePrefs((s) => s.setAppearOffline)
  const [showBlocked, setShowBlocked] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  // Online people first; otherwise most recently met first (the stored order).
  const { sorted, onlineCount } = useMemo(() => {
    const isOn = (p: Person) => {
      const s = presence[p.publicId]?.status
      return s === 'online' || s === 'in-room'
    }
    const on = people.filter(isOn)
    return { sorted: [...on, ...people.filter((p) => !isOn(p))], onlineCount: on.length }
  }, [people, presence])

  return (
    <section
      className="bg-sidebar border-border mt-4 flex flex-col gap-2 rounded-md border p-5"
      aria-labelledby="people-title"
      data-testid="people-section"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="people-title" className="section-title">
          Your people
          {onlineCount > 0 && (
            <span className="text-muted ml-2 font-normal normal-case" data-testid="people-online">
              {onlineCount} online
            </span>
          )}
        </h2>
        {people.length > 0 && (
          <button
            type="button"
            className="text-muted hover:text-fg text-xs"
            onClick={() => {
              setConfirmClear(true)
            }}
          >
            Forget everyone
          </button>
        )}
      </div>

      {people.length === 0 ? (
        <p className="text-muted text-xs">
          The hosts of rooms you join, and the people who join your rooms, show up here.
        </p>
      ) : (
        <ul className="-mx-2 max-h-72 overflow-y-auto" aria-label="Your people">
          {sorted.map((p) => (
            <PersonRow
              key={p.publicId}
              person={p}
              entry={presence[p.publicId]}
              onJoin={() => {
                if (beforeJoin()) joinPerson(p.publicId)
              }}
            />
          ))}
        </ul>
      )}

      {blocked.length > 0 && (
        <div>
          <button
            type="button"
            className="text-muted hover:text-fg flex items-center gap-1 text-xs"
            aria-expanded={showBlocked}
            onClick={() => {
              setShowBlocked((v) => !v)
            }}
          >
            <Codicon name={showBlocked ? 'chevron-down' : 'chevron-right'} />
            Blocked ({blocked.length})
          </button>
          {showBlocked && (
            <ul className="mt-1" aria-label="Blocked people">
              {blocked.map((b) => (
                <li
                  key={b.publicId}
                  className="flex items-center justify-between gap-2 py-0.5 text-xs"
                  data-testid="blocked-row"
                >
                  <span className="truncate">{b.name}</span>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      unblockPersonById(b.publicId)
                    }}
                  >
                    Unblock
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Wraps the hint as a whole under the label on narrow screens. */}
      <label className="text-fg flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <input
          type="checkbox"
          data-testid="appear-offline"
          checked={appearOffline}
          onChange={(e) => {
            setAppearOffline(e.target.checked)
          }}
        />
        <span className="whitespace-nowrap">Appear offline</span>
        <span className="text-muted">
          {appearOffline
            ? '(your people can’t see that you’re online)'
            : '(your people see when you’re online)'}
        </span>
      </label>

      <p className="text-muted text-[11px]">
        Kept in this browser only. Someone you haven&apos;t shared a room with for 90 days is
        forgotten. You see each other online only if you both have each other here.
      </p>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Forget everyone?"
        description="Your people list is cleared in this browser. People you blocked stay blocked."
        confirmLabel="Forget everyone"
        onConfirm={forgetEveryone}
      />
    </section>
  )
}
