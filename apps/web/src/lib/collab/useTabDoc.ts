import { useSyncExternalStore } from 'react'
import { useWorkspace } from '@/store/workspace'
import { soloDocs } from '../solo/soloDocs'
import { collab, type TabDoc } from './collab'

/** The live document of a tab; re-renders when it is (re)opened, reloaded or first synced. */
export function useTabDoc(tabId: string | null): { tabDoc: TabDoc | undefined; synced: boolean } {
  // Solo tabs are local documents; room tabs come from the server.
  const docs = useWorkspace((s) => (s.mode === 'solo' ? soloDocs : collab))
  useSyncExternalStore(docs.subscribe, docs.getVersion)
  const tabDoc = tabId === null ? undefined : docs.get(tabId)
  return { tabDoc, synced: tabDoc?.synced ?? false }
}
