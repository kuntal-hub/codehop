import { HEARTBEAT_INTERVAL_MS } from '@codeshare/shared'
import { useConnection } from '@/store/connection'
import { control } from './connection'
import { pauseCollab, resumeCollab } from './tabs/tabActions'

/**
 * Page lifecycle (§9):
 * - While the page is visible, a heartbeat every 4 minutes keeps the free-tier server awake.
 * - A page hidden for 10 minutes closes its sockets, so forgotten tabs let the server sleep. It
 *   reconnects (and rejoins) the moment it is shown again.
 */
export const HIDDEN_PAUSE_MS = 10 * 60_000

let started = false
let lastBeat = 0
let beatTimer: ReturnType<typeof setInterval> | null = null
let hiddenTimer: ReturnType<typeof setTimeout> | null = null
let paused = false

export function startLifecycle(): void {
  if (started) return
  started = true
  // The socket counts as a heartbeat when it (re)connects.
  control.onStatus((status) => {
    if (status === 'connected') lastBeat = Date.now()
  })
  document.addEventListener('visibilitychange', onVisibilityChange)
  onVisibilityChange()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    if (hiddenTimer) clearTimeout(hiddenTimer)
    hiddenTimer = null
    if (paused) resume()
    if (Date.now() - lastBeat >= HEARTBEAT_INTERVAL_MS) beat()
    beatTimer ??= setInterval(beat, HEARTBEAT_INTERVAL_MS)
  } else {
    if (beatTimer) clearInterval(beatTimer)
    beatTimer = null
    hiddenTimer ??= setTimeout(pause, HIDDEN_PAUSE_MS)
  }
}

function beat(): void {
  if (control.send({ type: 'heartbeat' })) lastBeat = Date.now()
}

function pause(): void {
  hiddenTimer = null
  if (paused || document.visibilityState === 'visible') return
  paused = true
  control.stop()
  pauseCollab()
}

function resume(): void {
  paused = false
  // The server may have gone to sleep meanwhile: count the wake-up time from now.
  useConnection.setState({ offlineSince: Date.now() })
  control.start()
  resumeCollab()
}
