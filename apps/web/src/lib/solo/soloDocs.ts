import { TAB_TEXT_FIELD } from '@codehop/shared'
import { toast } from 'sonner'
import { Awareness } from 'y-protocols/awareness'
import { IndexeddbPersistence, PREFERRED_TRIM_SIZE, storeState } from 'y-indexeddb'
import * as Y from 'yjs'
import type { TabDoc } from '../collab/collab'

const DB_PREFIX = 'codehop-solo-tab-'
/** y-indexeddb's object store of document updates. */
const UPDATES_STORE = 'updates'

/** An edit could not be stored on this device (one toast however many fail). */
function saveFailed(): void {
  toast.error("Your latest solo edits couldn't be saved on this device.", { id: 'solo-docs-save' })
}

/**
 * y-indexeddb, but every edit's write is committed at once.
 *
 * y-indexeddb writes each update in its own transaction and leaves it to auto-commit, which in
 * Chromium only happens after the page has been told that the write succeeded. Transactions on one
 * store run one after another, so on a busy page each keystroke's write waits for that round trip
 * of the one before; a reload right after typing then aborts the writes still waiting, and the last
 * keystrokes are lost. An explicit `commit()` lets the database finish each write on its own.
 */
class CommittedPersistence extends IndexeddbPersistence {
  constructor(name: string, doc: Y.Doc) {
    super(name, doc)
    doc.off('update', this._storeUpdate)
    this._storeUpdate = (update, origin) => {
      if (!this.db || origin === this) return
      // Runs inside the editor's change: a failure is reported, never thrown into it.
      try {
        const tx = this.db.transaction(UPDATES_STORE, 'readwrite')
        tx.objectStore(UPDATES_STORE).add(update)
        tx.commit()
        tx.onabort = saveFailed
      } catch {
        saveFailed()
        return
      }
      // As y-indexeddb does: once many updates pile up, merge them (debounced).
      if (++this._dbsize >= PREFERRED_TRIM_SIZE) {
        clearTimeout(this._storeTimeoutId as ReturnType<typeof setTimeout> | undefined)
        this._storeTimeoutId = setTimeout(() => {
          void storeState(this, false)
          this._storeTimeoutId = null
        }, this._storeTimeout)
      }
    }
    doc.on('update', this._storeUpdate)
  }
}

interface Entry {
  readonly tab: TabDoc
  readonly persistence: IndexeddbPersistence
}

/** Frees the in-memory doc and closes its database; the stored data stays. */
function destroyEntry(entry: Entry): void {
  entry.tab.awareness.destroy()
  // Rejects when the database never opened; there is nothing to close then.
  entry.persistence.destroy().catch(() => undefined)
  entry.tab.doc.destroy()
}

/**
 * The solo workspace's tab documents: local Y.Docs kept in IndexedDB, with the same read contract
 * as `CollabManager` (`get`, `subscribe`, `getVersion`) so the editors bind to them unchanged.
 */
export class SoloDocs {
  /** Docs that have been read back from storage (what `get` returns). */
  private readonly entries = new Map<string, Entry>()
  /** Docs still being read back. */
  private readonly opening = new Map<string, Promise<Entry>>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  private instances = 0

  /** Opens a persisted doc per id (resolves once all are read back) and closes any other doc. */
  async load(tabIds: readonly string[]): Promise<void> {
    const wanted = new Set(tabIds)
    for (const id of [...this.entries.keys(), ...this.opening.keys()]) {
      if (!wanted.has(id)) this.close(id)
    }
    await Promise.all(tabIds.map((id) => this.open(id)))
    this.changed()
  }

  /** A new tab document holding `content`. */
  async create(tabId: string, content: string): Promise<void> {
    const entry = await this.open(tabId)
    // Closed while it was being read: the content would go into a doc that is not stored.
    if (this.entries.get(tabId) !== entry)
      throw new Error(`Solo tab ${tabId} was closed before it was created`)
    if (content) entry.tab.text.insert(0, content)
    this.changed()
  }

  get(tabId: string): TabDoc | undefined {
    return this.entries.get(tabId)?.tab
  }

  /** Destroys the doc and deletes its stored data. */
  async remove(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId)
    this.entries.delete(tabId)
    this.opening.delete(tabId)
    if (entry) {
      entry.tab.awareness.destroy()
      // clearData closes the database before deleting it.
      await entry.persistence.clearData()
      entry.tab.doc.destroy()
    } else {
      const doc = new Y.Doc()
      await new IndexeddbPersistence(DB_PREFIX + tabId, doc).clearData()
      doc.destroy()
    }
    this.changed()
  }

  /** `remove` for each id, including ids that are not currently open. */
  async clear(ids: readonly string[]): Promise<void> {
    await Promise.all(ids.map((id) => this.remove(id)))
  }

  /** Destroys the in-memory docs and their persistence; stored data is kept. */
  closeAll(): void {
    for (const id of [...this.entries.keys(), ...this.opening.keys()]) this.close(id)
    this.changed()
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = (): number => this.version

  // -------------------------------------------------------------------------

  /** The doc for `tabId`; `get` only returns it once it has been read from storage. */
  private open(tabId: string): Promise<Entry> {
    const existing = this.entries.get(tabId)
    if (existing) return Promise.resolve(existing)
    const opening = this.opening.get(tabId)
    if (opening) return opening

    const doc = new Y.Doc()
    const persistence = new CommittedPersistence(DB_PREFIX + tabId, doc)
    const entry: Entry = {
      tab: {
        tabId,
        instance: ++this.instances,
        doc,
        text: doc.getText(TAB_TEXT_FIELD),
        awareness: new Awareness(doc),
        synced: true,
      },
      persistence,
    }
    // y-indexeddb only emits 'synced' on success; a database that cannot be opened rejects _db.
    const ready = new Promise<void>((resolve, reject) => {
      void persistence.whenSynced.then(() => resolve())
      persistence._db.catch(reject)
    })
    const promise: Promise<Entry> = ready.then(
      () => {
        if (this.opening.get(tabId) === promise) {
          this.opening.delete(tabId)
          this.entries.set(tabId, entry)
        } else {
          // Closed (closeAll, load without this id, remove) while it was still being read.
          destroyEntry(entry)
        }
        return entry
      },
      (error: unknown) => {
        if (this.opening.get(tabId) === promise) this.opening.delete(tabId)
        destroyEntry(entry)
        throw error
      },
    )
    this.opening.set(tabId, promise)
    return promise
  }

  private close(tabId: string): void {
    const entry = this.entries.get(tabId)
    this.entries.delete(tabId)
    this.opening.delete(tabId)
    if (entry) destroyEntry(entry)
  }

  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }
}

export const soloDocs = new SoloDocs()
