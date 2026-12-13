import { useEffect, useState } from 'react'
import { useConnection } from '@/store/connection'

/** A reconnect that takes longer than this is probably the free-tier server waking up. */
export const WAKE_AFTER_MS = 3000

/** `m:ss` */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Whether the server seems to be waking up, and for how long we've been waiting. Re-renders every
 * second while not connected.
 */
export function useWaking(): { waking: boolean; elapsedMs: number } {
  const status = useConnection((s) => s.status)
  const offlineSince = useConnection((s) => s.offlineSince)
  const [now, setNow] = useState(() => Date.now())
  const offline = status !== 'connected' && offlineSince !== null

  useEffect(() => {
    if (!offline) return
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(timer)
    }
  }, [offline])

  // `now` may predate `offlineSince` until the first tick: that reads as no time elapsed.
  const elapsedMs = offline ? Math.max(0, now - offlineSince) : 0
  return { waking: offline && elapsedMs >= WAKE_AFTER_MS, elapsedMs }
}
