import { useState } from 'react'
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

function relationLabel(p: Person): string {
  if (p.hostedMe && p.joinedMine) return 'You’ve hosted each other'
  return p.hostedMe ? 'Hosted a room you joined' : 'Joined your room'
}

function PersonRow({ person }: { person: Person }) {
  return (
    <li
      className="group hover:bg-list-hover flex items-center gap-2 rounded-[3px] px-2 py-1"
      data-testid="person-row"
    >
      <Codicon name="person" className="text-muted shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-fg-strong truncate" data-testid="person-name">
          {person.name}
        </div>
        <div className="text-muted truncate text-xs">
          {relationLabel(person)} · {lastTogetherLabel(person.lastTogether)}
        </div>
      </div>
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

/** "Your people" on the home page: who you met in rooms, kept in this browser only. */
export function PeopleSection() {
  const people = usePeople((s) => s.people)
  const blocked = usePeople((s) => s.blocked)
  const [showBlocked, setShowBlocked] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  return (
    <section
      className="bg-sidebar border-border mt-4 flex flex-col gap-2 rounded-md border p-5"
      aria-labelledby="people-title"
      data-testid="people-section"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="people-title" className="section-title">
          Your people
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
          {people.map((p) => (
            <PersonRow key={p.publicId} person={p} />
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

      <p className="text-muted text-[11px]">
        Kept in this browser only. Someone you haven&apos;t shared a room with for 90 days is
        forgotten.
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
