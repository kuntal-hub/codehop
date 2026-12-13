import { useSyncExternalStore } from 'react'
import { collab, type TabDoc } from './collab'

/** The live document of a tab; re-renders when it is (re)opened, reloaded or first synced. */
export function useTabDoc(tabId: string | null): { tabDoc: TabDoc | undefined; synced: boolean } {
  useSyncExternalStore(collab.subscribe, collab.getVersion)
  const tabDoc = tabId === null ? undefined : collab.get(tabId)
  return { tabDoc, synced: tabDoc?.synced ?? false }
}
