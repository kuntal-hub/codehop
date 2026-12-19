import { HEARTBEAT_INTERVAL_MS } from '@codehop/shared'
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

/** Stops the lifecycle, while it is started. */
let stopLifecycle: (() => void) | null = null
let lastBeat = 0
let beatTimer: ReturnType<typeof setInterval> | null = null
let hiddenTimer: ReturnType<typeof setTimeout> | null = null
let paused = false

/** Starts the heartbeat and the hidden-page pause, until the returned stop. */
export function startLifecycle(): () => void {
  if (stopLifecycle) return stopLifecycle
  // The socket counts as a heartbeat when it (re)connects.
  const offStatus = control.onStatus((status) => {
    if (status === 'connected') lastBeat = Date.now()
  })
  document.addEventListener('visibilitychange', onVisibilityChange)
  const stop = () => {
    if (stopLifecycle !== stop) return
    stopLifecycle = null
    offStatus()
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (beatTimer) clearInterval(beatTimer)
    beatTimer = null
    if (hiddenTimer) clearTimeout(hiddenTimer)
    hiddenTimer = null
    // Whoever stops the lifecycle stops the socket too: nothing is left to resume.
    paused = false
  }
  stopLifecycle = stop
  onVisibilityChange()
  return stop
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
