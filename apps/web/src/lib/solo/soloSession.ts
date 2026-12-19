import {
  DEFAULT_ROOM_SETTINGS,
  EXPORT_SCHEMA_VERSION,
  LIMITS,
  utf8ByteLength,
  type RoomExport,
} from '@codehop/shared'
import { toast } from 'sonner'
import { useConnection } from '@/store/connection'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { isSolo, useWorkspace } from '@/store/workspace'
import { hasPendingJoin } from '../invites'
import { createRoom, leaveRoom, startSession, stopSession } from '../session'
import { loadSoloDocs, tabText } from '../tabs/tabActions'
import type { SoloDocs } from './soloDocs'
import { acquireSoloLock, releaseSoloLock } from './soloLock'
import { loadSoloMeta, openSoloMetaStore, type SoloMeta, type SoloMetaStore } from './soloMeta'

/** Bumped by every enter and leave: an `enterSolo` that is no longer the latest gives up. */
let generation = 0
/** Set once the documents' code has loaded; nothing is open before that. */
let soloDocs: SoloDocs | null = null
/** The tab list's database while solo is open (null while it is being opened again). */
let metaStore: SoloMetaStore | null = null
let stopSaving: (() => void) | null = null
/**
 * Settles once the last tab-list write made so far is over (committed or failed). Writes to the
 * store run in the order they were made, so every earlier one is over by then too.
 */
let lastWrite: Promise<void> = Promise.resolve()
let persistAsked = false
/** Stops `watchRoom`'s subscription. */
let stopWatchingRoom: (() => void) | null = null
/** A Share under way, from its first wait for the server until it has its room or ends. */
interface PendingShare {
  onJoined: (code: string) => void
  /** Ends the share with `result` (stops its waits and timers). */
  done: (result: ShareResult) => void
}
/** Settled when the room is joined, fails or times out, the share is cancelled, or solo is left. */
let pendingShare: PendingShare | null = null

function saveFailed(): void {
  toast.error("The solo tab list couldn't be saved on this device.", { id: 'solo-save' })
}

/** Makes `write` the last write (see `lastWrite`), telling the user if it fails. */
function track(write: Promise<unknown>): void {
  lastWrite = write.then(() => undefined, saveFailed)
}

/**
 * Writes the tab list now, within the change that called it: nothing is awaited before the write
 * is made, so a reload or a crash right after a change cannot lose it. While the database is
 * being opened again nothing is written: it stores the list as it is then.
 */
function save(meta: SoloMeta): void {
  if (metaStore) track(metaStore.save(meta))
}

/** Saves the tab list whenever it changes, until `stopSaving` is called. */
function startSaving(): void {
  stopSaving?.()
  stopSaving = useTabs.subscribe((s, prev) => {
    if (s.tabs !== prev.tabs || s.activeId !== prev.activeId) {
      save({ tabs: s.tabs, activeId: s.activeId })
    }
  })
}

/** Opens the tab list's database; losing it while it is the open one opens it again. */
async function openMeta(): Promise<SoloMetaStore> {
  const store: SoloMetaStore = await openSoloMetaStore(() => {
    if (metaStore === store) reopenMeta()
  })
  return store
}

/**
 * The browser closed the tab list's database (site data cleared, or a newer version needs it):
 * open it again and store the current list, which may otherwise exist nowhere any more.
 */
function reopenMeta(): void {
  metaStore = null
  const gen = generation
  const before = lastWrite
  const reopened = (async () => {
    const store = await openMeta()
    if (gen !== generation) {
      store.close()
      return
    }
    metaStore = store
    // Discarding: it stores what is left itself.
    if (stopSaving === null) return
    const { tabs, activeId } = useTabs.getState()
    await store.save({ tabs, activeId })
  })()
  track(Promise.all([before, reopened]))
}

/**
 * While solo is open, a room this tab asked for (Share, an invite or a person's room accepted from
 * here) ends solo the moment it is joined. `room:joined` sets the room before it fills the tab
 * list, so solo is left (saver stopped, documents closed, mode `room`) before any room tab
 * arrives, and the room gets its tabs. A room nobody asked for any more (a create answered after
 * it was left) is ignored: solo stays as it is (and a room asked for later still ends it).
 *
 * Solo stops the server session, so in practice only Share gets here: no invite reaches solo.
 */
function watchRoom(): void {
  stopWatchingRoom?.()
  stopWatchingRoom = useRoom.subscribe((s, prev) => {
    if (s.info !== null && s.info.code !== prev.info?.code) {
      const share = pendingShare
      if (share === null && prev.intent === null && !hasPendingJoin()) return
      pendingShare = null
      leaveSolo()
      share?.onJoined(s.info.code)
      share?.done({ ok: true, code: s.info.code })
    } else if (s.error && !prev.error && pendingShare) {
      endShare(pendingShare, s.error.message)
    }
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
  // A room still joined (e.g. back here from a room through history) would keep sending its tab
  // events: leave it, so nothing of it can reach the solo tab list.
  const { info, intent } = useRoom.getState()
  if (info !== null || intent !== null) leaveRoom()
  // Solo contacts the server in no way: the session the home page (or a room) started stops here
  // (no socket, no presence, no heartbeat). Pages that need it start it again.
  stopSession()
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
  // The tab list's database, held open from here until solo is left.
  let store: SoloMetaStore | null = null
  try {
    soloDocs = await loadSoloDocs()
    store = await openMeta()
    if (gen !== generation) {
      store.close()
      return 'ok'
    }
    const meta = await store.load()
    if (gen !== generation) {
      store.close()
      return 'ok'
    }
    await soloDocs.load(meta.tabs.map((t) => t.id))
    // Left (or entered again) meanwhile: that call owns the docs now.
    if (gen !== generation) {
      store.close()
      return 'ok'
    }

    useTabs.setState({ tabs: [...meta.tabs], activeId: meta.activeId, newFileIn: null })
    metaStore = store
    useWorkspace.setState({ mode: 'solo' })
    startSaving()
    watchRoom()
  } catch (error) {
    if (store !== null && metaStore === store) metaStore = null
    store?.close()
    // Not open here after all: another tab may have it.
    if (gen === generation) releaseSoloLock()
    throw error
  }
  askForPersistentStorage()
  return 'ok'
}

/**
 * Closes the solo workspace (what is stored stays) and goes back to room mode. The workspace is
 * released for other browser tabs once the last tab-list save has finished. Calling it again once
 * left changes nothing: the tab list may belong to a room by then (after Share).
 */
export function leaveSolo(): void {
  generation++
  stopSaving?.()
  stopSaving = null
  // Writes already made still finish (and `lastWrite` settles once they have).
  const store = metaStore
  metaStore = null
  store?.close()
  stopWatchingRoom?.()
  stopWatchingRoom = null
  // A Share still waiting for its room ends here: nobody is sent to that room any more.
  const share = pendingShare
  pendingShare = null
  share?.done({ ok: false, message: null })
  // Destroys the docs at once: no edit is written after this (earlier ones are already queued).
  soloDocs?.closeAll()
  if (isSolo()) {
    useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
    useWorkspace.setState({ mode: 'room' })
  }
  releaseSoloLock(lastWrite)
}

/**
 * Deletes everything the solo workspace keeps on this device and leaves it open and empty (still
 * held by this browser tab). Order matters, because nothing may bring the old tabs back:
 * 1. the tab-list saver stops and the writes it made finish, so none lands after the list is
 *    cleared;
 * 2. the stored tab list is cleared (if that fails nothing has changed and the user is told);
 * 3. the open documents are destroyed (no editor can write them back), the tab list is emptied
 *    and saving resumes (a tab made now is a new one);
 * 4. the stored documents of every tab that was listed or open are deleted.
 */
export async function discardSolo(): Promise<void> {
  const docs = soloDocs
  if (!docs || stopSaving === null) return
  const gen = generation
  stopSaving()
  stopSaving = null
  let ids: string[]
  try {
    await lastWrite
    // Being opened again (the browser closed it): nothing is deleted this time.
    const store = metaStore
    if (!store) throw new Error('The solo tab list is not open')
    const stored = await store.load()
    // Taken over meanwhile: the workspace is not ours to delete any more.
    if (gen !== generation) return
    await store.clear()
    if (gen !== generation) return
    ids = [
      ...new Set([...stored.tabs.map((t) => t.id), ...useTabs.getState().tabs.map((t) => t.id)]),
    ]
  } catch {
    if (gen === generation) {
      // Nothing was deleted: carry on as before, and store what changed in the meantime.
      startSaving()
      const { tabs, activeId } = useTabs.getState()
      save({ tabs, activeId })
      toast.error("The solo workspace couldn't be discarded. Nothing was deleted.")
    }
    return
  }
  docs.closeAll()
  useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  startSaving()
  try {
    await docs.clear(ids)
  } catch {
    toast.error("Some solo content couldn't be deleted from this device.")
  }
}

/** How many tabs the solo workspace holds (after any save still in progress). */
export async function soloTabCount(): Promise<number> {
  await lastWrite
  return (await loadSoloMeta()).tabs.length
}

// ---------------------------------------------------------------------------
// Share as room
// ---------------------------------------------------------------------------

/** How long Share waits for the server before saying it can't be reached. */
const SHARE_CONNECT_TIMEOUT_MS = 10_000
const OFFLINE_MESSAGE = "Can't reach the server. Try again when you're online."
/** How long Share waits for the room once it has asked for it (the server answers at once). */
const SHARE_ROOM_TIMEOUT_MS = 20_000
const ROOM_TIMEOUT_MESSAGE = "The server didn't create the room in time. Try again."

/** Why these tabs can't go into a room (the first tab over 1 MB), or null when they can. */
export function soloShareCheck(tabs: readonly { title: string; content: string }[]): string | null {
  const big = tabs.find((t) => utf8ByteLength(t.content) > LIMITS.maxTabBytes)
  return big ? `${big.title} is larger than 1 MB; rooms can't hold it.` : null
}

/** The solo tabs as an export to create a room from (tabs only, Create room's defaults). */
export function soloRoomExport(now: number = Date.now()): RoomExport {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    // Never shown: the new room gets its own code.
    roomCode: '000000',
    exportedAt: new Date(now).toISOString(),
    settings: DEFAULT_ROOM_SETTINGS,
    participants: [],
    messages: [],
    tabs: useTabs.getState().tabs.map((t) => ({
      title: t.title,
      language: t.language,
      content: tabText(t.id),
    })),
  }
}

/**
 * Starts the session and calls `then` once the server is reached (true) or after `ms` (false).
 * Returns a stop: `then` is not called after it.
 *
 * `then(true)` runs a microtask after the status turns `connected`: the status changes before the
 * welcome message is handled, and that handler runs any room intent already set. Asking for the
 * room in between would send `room:create` twice (two rooms, the import going to the first).
 */
function connect(ms: number, then: (reached: boolean) => void): () => void {
  startSession()
  let stopped = false
  const reached = () => {
    void Promise.resolve().then(() => {
      if (!stopped) then(true)
    })
  }
  if (useConnection.getState().status === 'connected') {
    reached()
    return () => {
      stopped = true
    }
  }
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    unsubscribe()
  }
  const timer = setTimeout(() => {
    stop()
    then(false)
  }, ms)
  const unsubscribe = useConnection.subscribe((s) => {
    if (s.status !== 'connected') return
    clearTimeout(timer)
    unsubscribe()
    reached()
  })
  return stop
}

/** A failed share says why in `message`; null when there is nothing to say (solo was left). */
export type ShareResult = { ok: true; code: string } | { ok: false; message: string | null }

/**
 * Ends `share` without a room, still in solo: the room it asked for (if any) is left, so a late
 * answer goes nowhere, and the session stops again (solo doesn't use the server). Nothing of the
 * solo workspace changes.
 */
function endShare(share: PendingShare, message: string | null): void {
  if (pendingShare !== share) return
  pendingShare = null
  const { info, intent } = useRoom.getState()
  if (info !== null || intent !== null) leaveRoom()
  stopSession()
  share.done({ ok: false, message })
}

/**
 * Cancels the share under way (the user closed the Share dialog): as if it had never started.
 * Does nothing once the room is joined.
 */
export function cancelSoloShare(): void {
  if (pendingShare) endShare(pendingShare, null)
}

/**
 * Share as room: creates a new room holding a copy of the solo tabs. The solo workspace stays as
 * it is on this device. Nothing changes when a tab is too large, the server can't be reached, the
 * room doesn't come in time or the share is cancelled; the session it started stops again then.
 *
 * Order matters, so that nothing of the room is saved as the solo workspace: the moment the room
 * is joined, and before its tabs fill the tab list, `watchRoom` leaves solo. Then `onJoined` runs
 * (still before the room's tabs arrive, so the caller can close the dialog and go to the room in
 * the same update), and the import job fills the room. Leaving solo before that ends the share:
 * `{ ok: false, message: null }`, `onJoined` never runs, and the session is left to the page solo
 * was left for.
 */
export function shareSoloAsRoom(onJoined: (code: string) => void): Promise<ShareResult> {
  const data = soloRoomExport()
  const refusal = soloShareCheck(data.tabs)
  if (refusal !== null) return Promise.resolve({ ok: false, message: refusal })
  if (!isSolo()) return Promise.resolve({ ok: false, message: null })
  if (pendingShare) endShare(pendingShare, null)
  return new Promise<ShareResult>((resolve) => {
    let stopWaiting: () => void = () => undefined
    let roomTimer: ReturnType<typeof setTimeout> | null = null
    const share: PendingShare = {
      onJoined,
      done: (result) => {
        stopWaiting()
        if (roomTimer) clearTimeout(roomTimer)
        resolve(result)
      },
    }
    // Settled by `watchRoom` (joined or failed), `endShare` (offline, too slow, cancelled) or
    // `leaveSolo`.
    pendingShare = share
    stopWaiting = connect(SHARE_CONNECT_TIMEOUT_MS, (reached) => {
      if (pendingShare !== share) return
      if (!reached) {
        endShare(share, OFFLINE_MESSAGE)
        return
      }
      roomTimer = setTimeout(() => {
        endShare(share, ROOM_TIMEOUT_MESSAGE)
      }, SHARE_ROOM_TIMEOUT_MS)
      createRoom(data.settings, { data, includeChat: false })
    })
  })
}
