import type { PublicId } from '@codeshare/shared'
import { create } from 'zustand'
import { local } from '@/lib/storage'
import {
  blockPerson,
  EMPTY_PEOPLE,
  parsePeople,
  prunePeople,
  recordMeetings,
  removePerson,
  renamePersonIn,
  serializePeople,
  unblockPerson,
  type Meeting,
  type PeopleData,
} from './peopleModel'

/** localStorage key (see lib/storage.ts for what localStorage may hold). */
const KEY = 'people'

function load(): PeopleData {
  return prunePeople(parsePeople(local.get(KEY)), Date.now())
}

export const usePeople = create<PeopleData>(() => load())

/**
 * Read-modify-write against localStorage, so changes made meanwhile in another tab of this
 * browser are kept rather than overwritten.
 */
function update(change: (data: PeopleData) => PeopleData): void {
  const current = load()
  const next = change(current)
  if (next !== current) local.set(KEY, serializePeople(next))
  usePeople.setState(next, true)
}

if (typeof window !== 'undefined') {
  local.onChange(KEY, () => {
    usePeople.setState(load(), true)
  })
}

export function rememberMeetings(meetings: Meeting[]): void {
  if (meetings.length === 0) return
  update((data) => recordMeetings(data, meetings, Date.now()))
}

export function renamePerson(publicId: string, name: string): void {
  // Most updates carry the name we already have: skip the storage round-trip then.
  if (usePeople.getState().people.find((p) => p.publicId === publicId)?.name === name) return
  update((data) => renamePersonIn(data, publicId, name))
}

export function forgetPerson(publicId: string): void {
  update((data) => removePerson(data, publicId))
}

export function blockPersonById(publicId: PublicId, name: string): void {
  update((data) => blockPerson(data, publicId, name, Date.now()))
}

export function unblockPersonById(publicId: string): void {
  update((data) => unblockPerson(data, publicId))
}

/** Forgets everyone (blocked people stay blocked). */
export function forgetEveryone(): void {
  update((data) => (data.people.length === 0 ? data : { ...data, people: EMPTY_PEOPLE.people }))
}
