import { create } from 'zustand'

/**
 * Which Markdown tabs show their preview. Personal and kept for this page only: never stored and
 * never sent to the room.
 */
export const useMarkdownPreview = create<{ open: Record<string, true> }>(() => ({ open: {} }))

export function togglePreview(tabId: string): void {
  useMarkdownPreview.setState((s) => {
    const { [tabId]: wasOpen, ...rest } = s.open
    return { open: wasOpen ? rest : { ...rest, [tabId]: true } }
  })
}

export function isPreviewOpen(tabId: string): boolean {
  return useMarkdownPreview.getState().open[tabId] === true
}
