import type { PresenceEntry } from '@codeshare/shared'
import { create } from 'zustand'

interface PresenceState {
  /**
   * What the server last said about each of your people. Empty while not connected: their status
   * is unknown then, which the UI shows differently from "offline".
   */
  byId: Record<string, PresenceEntry>
}

export const usePresence = create<PresenceState>(() => ({ byId: {} }))

export function applyPresence(entries: PresenceEntry[]): void {
  if (entries.length === 0) return
  usePresence.setState((s) => {
    const byId = { ...s.byId }
    for (const e of entries) byId[e.publicId] = e
    return { byId }
  })
}

export function clearPresence(): void {
  usePresence.setState({ byId: {} })
}
