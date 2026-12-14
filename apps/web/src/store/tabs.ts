import { create } from 'zustand'
import { LIMITS, tabTitleSchema, type TabMeta } from '@codeshare/shared'

interface TabsState {
  /** Open tabs in creation order. */
  tabs: TabMeta[]
  /** The tab shown in the editor group (local to this browser). */
  activeId: string | null
  /** Where the "new file" name box is open, if anywhere (local to this browser). */
  newFileIn: NewFilePlace | null
}

export type NewFilePlace = 'explorer' | 'tabs'

export const useTabs = create<TabsState>(() => ({ tabs: [], activeId: null, newFileIn: null }))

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

/**
 * Why `name` can't be a new tab's name (VS Code's wording), or null if it can. Tabs have no
 * folders, so `/` and `\` are refused rather than creating one.
 */
export function newFileNameError(name: string, tabs: TabMeta[]): string | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'A file name must be provided.'
  if (trimmed === '.' || trimmed === '..') return `The name ${trimmed} is not valid as a file name.`
  if (/[\\/]/.test(trimmed)) return "Folders aren't supported: a name can't contain / or \\."
  if (trimmed.length > LIMITS.maxTabTitleLength) {
    return `A name can be at most ${String(LIMITS.maxTabTitleLength)} characters long.`
  }
  if (!tabTitleSchema.safeParse(trimmed).success) {
    return `The name ${trimmed} is not valid as a file name.`
  }
  const lower = trimmed.toLowerCase()
  if (tabs.some((t) => t.title.toLowerCase() === lower)) {
    return `A file ${trimmed} already exists. Please choose a different name.`
  }
  return null
}

/** `base.ext`, or `base-2.ext`, `base-3.ext`… if taken. */
export function uniqueTitle(tabs: TabMeta[], base: string, ext: string): string {
  const taken = new Set(tabs.map((t) => t.title.toLowerCase()))
  for (let n = 1; ; n++) {
    const title = n === 1 ? `${base}.${ext}` : `${base}-${String(n)}.${ext}`
    if (!taken.has(title.toLowerCase())) return title
  }
}
