import type { PresenceEntry } from '@codeshare/shared'
import { renamePerson, usePeople } from '@/store/people'
import { usePrefs } from '@/store/prefs'
import { applyPresence, clearPresence } from '@/store/presence'
import { control } from './connection'
import { local } from './storage'

/*
 * Presence (step 2 of "your people"): the server is told whom we follow and whether we may be
 * seen; it answers with who of them is online. Sent after every welcome and whenever the list of
 * people or the "Appear offline" switch changes.
 */

let started = false
/** What the current connection was last sent, to skip repeats. */
let lastSent: string | null = null

export function startPresence(): void {
  if (started) return
  started = true
  usePeople.subscribe(() => {
    syncPresence()
  })
  usePrefs.subscribe((s, prev) => {
    if (s.appearOffline !== prev.appearOffline) syncPresence()
  })
  // "Appear offline" in one tab applies to every tab of this browser.
  local.onChange('appearOffline', () => {
    usePrefs.setState({ appearOffline: local.get('appearOffline') === '1' })
  })
  control.onStatus((status) => {
    if (status === 'connected') return
    lastSent = null
    clearPresence()
  })
}

/** Sends our list and switch, unless the server already has exactly these. */
export function syncPresence(force = false): void {
  const people = usePeople.getState().people.map((p) => p.publicId)
  const visible = !usePrefs.getState().appearOffline
  const key = JSON.stringify([people, visible])
  if (!force && key === lastSent) return
  if (control.send({ type: 'presence:sync', people, visible })) lastSent = key
}

export function onPresenceUpdate(entries: PresenceEntry[]): void {
  applyPresence(entries)
  // Keep the names in the list up to date (people rename themselves).
  for (const e of entries) if (e.name !== undefined) renamePerson(e.publicId, e.name)
}
