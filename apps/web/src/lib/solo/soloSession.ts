import { toast } from 'sonner'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { loadSoloDocs } from '../tabs/tabActions'
import type { SoloDocs } from './soloDocs'
import { acquireSoloLock, releaseSoloLock } from './soloLock'
import { loadSoloMeta, saveSoloMeta, type SoloMeta } from './soloMeta'

/** Bumped by every enter and leave: an `enterSolo` that is no longer the latest gives up. */
let generation = 0
/** Set once the documents' code has loaded; nothing is open before that. */
let soloDocs: SoloDocs | null = null
let stopSaving: (() => void) | null = null
/** Metadata saves run one after another, so the last state is the one stored. */
let saving: Promise<void> = Promise.resolve()
let persistAsked = false

function queueSave(meta: SoloMeta): void {
  saving = saving
    .then(() => saveSoloMeta(meta))
    .catch(() => {
      toast.error("The solo tab list couldn't be saved on this device.", { id: 'solo-save' })
    })
}

/** Asks the browser not to evict the workspace under storage pressure (silently, once). */
function askForPersistentStorage(): void {
  if (persistAsked) return
  persistAsked = true
  // Missing outside secure contexts (plain http on another host than localhost).
  const storage = navigator.storage as StorageManager | undefined
  void storage?.persist().catch(() => false)
}

/**
 * Opens the solo workspace: takes it for this browser tab, reads the tab list and every tab's
 * document from this device, shows them, then keeps the tab list saved. `'busy'` (nothing read)
 * when another browser tab has it. Once open, another tab taking it over closes it here
 * (`leaveSolo`) and then calls `onLost`. Rejects when the device's storage can't be read.
 */
export async function enterSolo(onLost: () => void = () => undefined): Promise<'ok' | 'busy'> {
  const gen = ++generation
  const lock = await acquireSoloLock(() => {
    // Only the session this lock was taken for: a later one has its own.
    if (gen !== generation) return
    leaveSolo()
    onLost()
  })
  // Nothing is read before the lock is held: the other tab may still be writing.
  if (lock === 'busy') return 'busy'
  // Left meanwhile: `leaveSolo` has released the lock.
  if (gen !== generation) return 'ok'
  try {
    soloDocs = await loadSoloDocs()
    const meta = await loadSoloMeta()
    if (gen !== generation) return 'ok'
    await soloDocs.load(meta.tabs.map((t) => t.id))
    // Left (or entered again) meanwhile: that call owns the docs now.
    if (gen !== generation) return 'ok'

    useTabs.setState({ tabs: [...meta.tabs], activeId: meta.activeId, newFileIn: null })
    useWorkspace.setState({ mode: 'solo' })
    stopSaving = useTabs.subscribe((s, prev) => {
      if (s.tabs !== prev.tabs || s.activeId !== prev.activeId) {
        queueSave({ tabs: s.tabs, activeId: s.activeId })
      }
    })
  } catch (error) {
    // Not open here after all: another tab may have it.
    if (gen === generation) releaseSoloLock()
    throw error
  }
  askForPersistentStorage()
  return 'ok'
}

/**
 * Closes the solo workspace (what is stored stays) and goes back to room mode. The workspace is
 * released for other browser tabs once the last tab-list save has finished.
 */
export function leaveSolo(): void {
  generation++
  stopSaving?.()
  stopSaving = null
  // Destroys the docs at once: no edit is written after this (earlier ones are already queued).
  soloDocs?.closeAll()
  useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  useWorkspace.setState({ mode: 'room' })
  releaseSoloLock(saving)
}

/** How many tabs the solo workspace holds (after any save still in progress). */
export async function soloTabCount(): Promise<number> {
  await saving
  return (await loadSoloMeta()).tabs.length
}
