import { tabMetaSchema, type TabMeta } from '@codehop/shared'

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
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open the solo database'))
  })
}

/** Runs one request in a transaction on the `meta` store; resolves once the transaction commits. */
async function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = op(tx.objectStore(STORE))
      // One request: commit now rather than after the page hears back (see CommittedPersistence).
      tx.commit()
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error ?? new Error('Solo database transaction failed'))
      tx.onabort = () => reject(tx.error ?? new Error('Solo database transaction aborted'))
    })
  } finally {
    db.close()
  }
}

const EMPTY: SoloMeta = { tabs: [], activeId: null }

/** The stored workspace, with tabs that fail validation dropped. Empty when nothing is stored. */
export async function loadSoloMeta(): Promise<SoloMeta> {
  const raw: unknown = await run('readonly', (s) => s.get(KEY))
  if (typeof raw !== 'object' || raw === null) return { ...EMPTY }
  const { tabs: rawTabs, activeId: rawActive } = raw as { tabs?: unknown; activeId?: unknown }
  const tabs: TabMeta[] = []
  if (Array.isArray(rawTabs)) {
    for (const t of rawTabs) {
      const parsed = tabMetaSchema.safeParse(t)
      if (parsed.success) tabs.push(parsed.data)
    }
  }
  const activeId =
    typeof rawActive === 'string' && tabs.some((t) => t.id === rawActive)
      ? rawActive
      : (tabs[0]?.id ?? null)
  return { tabs, activeId }
}

export async function saveSoloMeta(meta: SoloMeta): Promise<void> {
  await run('readwrite', (s) => s.put({ tabs: meta.tabs, activeId: meta.activeId }, KEY))
}

export async function clearSoloMeta(): Promise<void> {
  await run('readwrite', (s) => s.delete(KEY))
}
