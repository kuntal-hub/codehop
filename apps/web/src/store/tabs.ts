import { create } from 'zustand'
import type { TabMeta } from '@codeshare/shared'

interface TabsState {
  /** Open tabs in creation order. */
  tabs: TabMeta[]
  /** The tab shown in the editor group (local to this browser). */
  activeId: string | null
}

export const useTabs = create<TabsState>(() => ({ tabs: [], activeId: null }))

/** Insert or replace a tab, keeping creation order. */
export function upsertTab(tabs: TabMeta[], tab: TabMeta): TabMeta[] {
  const i = tabs.findIndex((t) => t.id === tab.id)
  if (i < 0) return [...tabs, tab].sort((a, b) => a.createdAt - b.createdAt)
  const next = tabs.slice()
  next[i] = tab
  return next
}

/** The tab to show after `closedId` disappears: its right neighbour, else its left one. */
export function neighbourAfterClose(
  tabs: TabMeta[],
  closedId: string,
  activeId: string | null,
): string | null {
  if (activeId !== closedId) return activeId
  const i = tabs.findIndex((t) => t.id === closedId)
  const rest = tabs.filter((t) => t.id !== closedId)
  if (rest.length === 0) return null
  return (rest[Math.min(Math.max(i, 0), rest.length - 1)] ?? rest[0])?.id ?? null
}

/** A title like `Untitled-3` that isn't taken yet. */
export function nextUntitled(tabs: TabMeta[]): string {
  const taken = new Set(tabs.map((t) => t.title.toLowerCase()))
  for (let n = 1; ; n++) {
    const title = `Untitled-${String(n)}`
    if (!taken.has(title.toLowerCase())) return title
  }
}

/** `base.ext`, or `base-2.ext`, `base-3.ext`… if taken. */
export function uniqueTitle(tabs: TabMeta[], base: string, ext: string): string {
  const taken = new Set(tabs.map((t) => t.title.toLowerCase()))
  for (let n = 1; ; n++) {
    const title = n === 1 ? `${base}.${ext}` : `${base}-${String(n)}.${ext}`
    if (!taken.has(title.toLowerCase())) return title
  }
}
