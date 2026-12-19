import type { PresenceEntry } from '@codehop/shared'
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

/** Stops presence, while it is started. */
let stopPresence: (() => void) | null = null
/** What the current connection was last sent, to skip repeats. */
let lastSent: string | null = null

/** Starts keeping the server told (see above), until the returned stop. */
export function startPresence(): () => void {
  if (stopPresence) return stopPresence
  // Started again (back from solo): another tab may have changed "Appear offline" meanwhile.
  const appearOffline = local.get('appearOffline') === '1'
  if (usePrefs.getState().appearOffline !== appearOffline) usePrefs.setState({ appearOffline })
  const stops = [
    usePeople.subscribe(() => {
      syncPresence()
    }),
    usePrefs.subscribe((s, prev) => {
      if (s.appearOffline !== prev.appearOffline) syncPresence()
    }),
    // "Appear offline" in one tab applies to every tab of this browser.
    local.onChange('appearOffline', () => {
      usePrefs.setState({ appearOffline: local.get('appearOffline') === '1' })
    }),
    control.onStatus((status) => {
      if (status === 'connected') return
      lastSent = null
      clearPresence()
    }),
  ]
  const stop = () => {
    if (stopPresence !== stop) return
    stopPresence = null
    for (const fn of stops) fn()
    lastSent = null
    clearPresence()
  }
  stopPresence = stop
  return stop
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
