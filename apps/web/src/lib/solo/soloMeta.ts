import { LIMITS, tabLanguageSchema, ulidSchema, type TabMeta } from '@codehop/shared'

/**
 * The solo workspace's tab list, kept in one IndexedDB record. The tab contents live in their own
 * y-indexeddb databases (`codehop-solo-tab-<tabId>`); this store only holds which tabs exist.
 */
export const SOLO_OWNER_ID = 'solo-local-owner'

export interface SoloMeta {
  tabs: TabMeta[]
  activeId: string | null
}

const DB_NAME = 'codehop-solo'
const STORE = 'meta'
const KEY = 'workspace'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => {
      resolve(req.result)
    }
    req.onerror = () => {
      reject(req.error ?? new Error('Could not open the solo database'))
    }
  })
}

/**
 * Runs one request in a transaction on the `meta` store of `db`. The request is made before this
 * returns (nothing is awaited first); the promise settles once the transaction has committed or
 * failed. Transactions that write the store run in the order they were made.
 */
function request<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // Throws when the connection is closed or the value can't be stored: rejects instead.
    const tx = db.transaction(STORE, mode)
    const req = op(tx.objectStore(STORE))
    // One request: commit now rather than after the page hears back (see CommittedPersistence).
    tx.commit()
    tx.oncomplete = () => {
      resolve(req.result)
    }
    tx.onerror = () => {
      reject(tx.error ?? new Error('Solo database transaction failed'))
    }
    tx.onabort = () => {
      reject(tx.error ?? new Error('Solo database transaction aborted'))
    }
  })
}

/** `request` on a connection of its own, closed once the transaction is over. */
async function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await request(db, mode, op)
  } finally {
    db.close()
  }
}

/**
 * One stored tab, as leniently as is safe: a tab is kept whenever it has a usable id (its content
 * is stored under that id), so a list written by another app version never loses tabs. What this
 * version can't use is filled in: an unknown language becomes plain text.
 */
function parseTab(raw: unknown): TabMeta | null {
  if (typeof raw !== 'object' || raw === null) return null
  const t = raw as Partial<Record<keyof TabMeta, unknown>>
  const id = ulidSchema.safeParse(t.id)
  if (!id.success) return null
  const title =
    typeof t.title === 'string' && t.title.trim() !== ''
      ? t.title.slice(0, LIMITS.maxTabTitleLength)
      : 'untitled.txt'
  const language = tabLanguageSchema.safeParse(t.language)
  return {
    id: id.data,
    title,
    language: language.success ? language.data : 'plaintext',
    // Solo has one owner and no locks.
    ownerId: SOLO_OWNER_ID,
    createdAt: typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) ? t.createdAt : 0,
  }
}

function parseMeta(raw: unknown): SoloMeta {
  if (typeof raw !== 'object' || raw === null) return { tabs: [], activeId: null }
  const { tabs: rawTabs, activeId: rawActive } = raw as { tabs?: unknown; activeId?: unknown }
  const tabs: TabMeta[] = []
  if (Array.isArray(rawTabs)) {
    for (const t of rawTabs) {
      const parsed = parseTab(t)
      if (parsed && !tabs.some((other) => other.id === parsed.id)) tabs.push(parsed)
    }
  }
  const activeId =
    typeof rawActive === 'string' && tabs.some((t) => t.id === rawActive)
      ? rawActive
      : (tabs[0]?.id ?? null)
  return { tabs, activeId }
}

function record(meta: SoloMeta): SoloMeta {
  return { tabs: meta.tabs, activeId: meta.activeId }
}

/** The stored workspace (see `parseTab` for what is kept). Empty when nothing is stored. */
export async function loadSoloMeta(): Promise<SoloMeta> {
  return parseMeta(await run('readonly', (s) => s.get(KEY)))
}

export async function saveSoloMeta(meta: SoloMeta): Promise<void> {
  await run('readwrite', (s) => s.put(record(meta), KEY))
}

export async function clearSoloMeta(): Promise<void> {
  await run('readwrite', (s) => s.delete(KEY))
}

/** The tab list's database, held open while the solo workspace is (see `openSoloMetaStore`). */
export interface SoloMetaStore {
  load(): Promise<SoloMeta>
  /**
   * Writes `meta`. The write is made in this call, so a reload or a crash right after it cannot
   * lose it; the promise settles once it is committed (or rejects if it failed).
   */
  save(meta: SoloMeta): Promise<void>
  clear(): Promise<void>
  /** Closes the connection. Writes already made still finish. */
  close(): void
}

/**
 * Opens the tab list's database and keeps it open until `close`. `onLost` runs if the connection
 * goes without `close`: the browser closed it (site data cleared), or another page needs a newer
 * version of the database (it is closed so that page isn't blocked). Writes fail after that.
 */
export async function openSoloMetaStore(onLost: () => void): Promise<SoloMetaStore> {
  const db = await openDb()
  let open = true
  const lose = () => {
    if (!open) return
    open = false
    onLost()
  }
  db.onclose = lose
  db.onversionchange = () => {
    db.close()
    lose()
  }
  return {
    load: async () => parseMeta(await request(db, 'readonly', (s) => s.get(KEY))),
    save: async (meta) => {
      await request(db, 'readwrite', (s) => s.put(record(meta), KEY))
    },
    clear: async () => {
      await request(db, 'readwrite', (s) => s.delete(KEY))
    },
    close: () => {
      open = false
      db.onclose = null
      db.onversionchange = null
      db.close()
    },
  }
}
