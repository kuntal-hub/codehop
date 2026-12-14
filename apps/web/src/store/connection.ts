import { create } from 'zustand'
import type { ConnectionStatus } from '@/lib/control/ControlClient'

interface ConnectionState {
  status: ConnectionStatus
  /** When the current status began. */
  since: number
  /**
   * When we last stopped being connected (or the page loaded): how long the server has been
   * unreachable, for the "Waking server" countdown. Null while connected.
   */
  offlineSince: number | null
  bootId: string | null
  /** The server's uptime at `uptimeAt` (from the last welcome). */
  uptimeSec: number
  uptimeAt: number
  /** Rooms can be restored while the server's uptime is below this (§9). */
  restoreWindowSec: number
  /** Our own public id (from the last welcome). */
  publicId: string | null
}

export const useConnection = create<ConnectionState>(() => ({
  status: 'connecting',
  since: Date.now(),
  offlineSince: Date.now(),
  bootId: null,
  uptimeSec: 0,
  uptimeAt: Date.now(),
  restoreWindowSec: 0,
  publicId: null,
}))

/** Whether the server is still inside its restore window (estimated from the last welcome). */
export function inRestoreWindow(now = Date.now()): boolean {
  const { uptimeSec, uptimeAt, restoreWindowSec } = useConnection.getState()
  return uptimeSec + (now - uptimeAt) / 1000 < restoreWindowSec
}
