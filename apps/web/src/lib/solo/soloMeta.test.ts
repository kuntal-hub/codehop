import 'fake-indexeddb/auto'
import type { TabMeta } from '@codehop/shared'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SOLO_OWNER_ID,
  clearSoloMeta,
  loadSoloMeta,
  openSoloMetaStore,
  saveSoloMeta,
} from './soloMeta'

const tab = (id: string, title: string): TabMeta => ({
  id,
  title,
  language: 'typescript',
  ownerId: SOLO_OWNER_ID,
  createdAt: 1000,
})

const A = '01HZX0000000000000000000AA'
const B = '01HZX0000000000000000000BB'

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('soloMeta', () => {
  it('loads an empty workspace when nothing is stored', async () => {
    expect(await loadSoloMeta()).toEqual({ tabs: [], activeId: null })
  })

  it('saves and loads tabs in order with the active tab', async () => {
    const meta = { tabs: [tab(A, 'a.ts'), tab(B, 'b.ts')], activeId: B }
    await saveSoloMeta(meta)
    expect(await loadSoloMeta()).toEqual(meta)
  })

  it('keeps a tab whose language this version no longer knows, as plain text', async () => {
    // A later (or earlier) app version stored a language id this one doesn't have.
    const other = { ...tab(B, 'b.ts'), language: 'not-a-language' } as unknown as TabMeta
    await saveSoloMeta({ tabs: [tab(A, 'a.ts'), other], activeId: B })
    expect(await loadSoloMeta()).toEqual({
      tabs: [tab(A, 'a.ts'), { ...tab(B, 'b.ts'), language: 'plaintext' }],
      activeId: B,
    })
  })

  it('keeps tabs with other fields it cannot use, filling them in', async () => {
    const odd = {
      id: B,
      title: 42,
      language: 'python',
      ownerId: 'someone else',
      lockedBy: 'whoever',
      createdAt: 'yesterday',
      extra: true,
    } as unknown as TabMeta
    await saveSoloMeta({ tabs: [odd], activeId: B })
    expect(await loadSoloMeta()).toEqual({
      tabs: [
        { id: B, title: 'untitled.txt', language: 'python', ownerId: SOLO_OWNER_ID, createdAt: 0 },
      ],
      activeId: B,
    })
  })

  it('drops only entries without a usable id (and repeated ids)', async () => {
    const noId = { ...tab(A, 'a.ts'), id: 'nope' }
    await saveSoloMeta({
      tabs: [noId, null, 'x', tab(B, 'b.ts'), tab(B, 'again.ts')] as unknown as TabMeta[],
      activeId: A,
    })
    // The active tab was dropped, so the first remaining tab becomes active.
    expect(await loadSoloMeta()).toEqual({ tabs: [tab(B, 'b.ts')], activeId: B })
  })

  it('has no active tab when no stored tab has a usable id', async () => {
    const bad = { ...tab(A, 'a.ts'), id: 'nope' }
    await saveSoloMeta({ tabs: [bad], activeId: A })
    expect(await loadSoloMeta()).toEqual({ tabs: [], activeId: null })
  })

  it('clear removes everything', async () => {
    await saveSoloMeta({ tabs: [tab(A, 'a.ts')], activeId: A })
    await clearSoloMeta()
    expect(await loadSoloMeta()).toEqual({ tabs: [], activeId: null })
  })
})

describe('the open solo store', () => {
  it('issues the write within the call, before anything is awaited', async () => {
    const store = await openSoloMetaStore(() => undefined)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')
    const meta = { tabs: [tab(A, 'a.ts')], activeId: A }
    const written = store.save(meta)
    expect(put).toHaveBeenCalledOnce()
    expect(put).toHaveBeenCalledWith(meta, 'workspace')
    await written
    expect(await store.load()).toEqual(meta)
    store.close()
  })

  it('stores writes in the order they were made, and finishes them after close', async () => {
    const store = await openSoloMetaStore(() => undefined)
    const last = { tabs: [tab(B, 'b.ts')], activeId: B }
    void store.save({ tabs: [tab(A, 'a.ts')], activeId: A })
    void store.save({ tabs: [tab(A, 'a.ts'), tab(B, 'b.ts')], activeId: B })
    const written = store.save(last)
    store.close()
    await written
    expect(await loadSoloMeta()).toEqual(last)
  })

  it('rejects (and does not throw) when the write cannot be made', async () => {
    const store = await openSoloMetaStore(() => undefined)
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Not cloneable', 'DataCloneError')
    })
    let written: Promise<void> | null = null
    expect(() => {
      written = store.save({ tabs: [], activeId: null })
    }).not.toThrow()
    await expect(written).rejects.toThrow('Not cloneable')
    store.close()
  })

  it('lets a newer version of the database in, and says the store was lost', async () => {
    const onLost = vi.fn()
    await openSoloMetaStore(onLost)
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('codehop-solo', 2)
      req.onsuccess = () => {
        resolve(req.result)
      }
      req.onerror = () => {
        reject(req.error ?? new Error('open failed'))
      }
      req.onblocked = () => {
        reject(new Error('blocked by the open store'))
      }
    })
    upgraded.close()
    expect(onLost).toHaveBeenCalledOnce()
  })

  it('says the store was lost when the browser closes it (site data cleared)', async () => {
    const open = vi.spyOn(indexedDB, 'open')
    const onLost = vi.fn()
    await openSoloMetaStore(onLost)
    const db = (open.mock.results[0]!.value as IDBOpenDBRequest).result
    // What the browser does: closes the connection, then fires `close` at it.
    db.close()
    db.onclose?.call(db, new Event('close'))
    expect(onLost).toHaveBeenCalledOnce()
  })

  it('says nothing was lost when it is closed on purpose', async () => {
    const onLost = vi.fn()
    const store = await openSoloMetaStore(onLost)
    store.close()
    const deleted = await new Promise<boolean>((resolve) => {
      const req = indexedDB.deleteDatabase('codehop-solo')
      req.onsuccess = () => {
        resolve(true)
      }
      req.onblocked = () => {
        resolve(false)
      }
    })
    expect(deleted).toBe(true)
    expect(onLost).not.toHaveBeenCalled()
  })
})
