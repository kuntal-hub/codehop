import 'fake-indexeddb/auto'
import type { TabMeta } from '@codehop/shared'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabs } from '@/store/tabs'
import { enterSolo, leaveSolo, soloTabCount } from './soloSession'
import { loadSoloMeta } from './soloMeta'

/*
 * The solo tab list against a real (fake) IndexedDB: every change is written in the change itself,
 * so a reload or a crash right after it cannot lose it.
 */

const h = vi.hoisted(() => ({ toastError: vi.fn() }))

vi.mock('sonner', () => ({ toast: { error: h.toastError } }))

vi.mock('./soloLock', () => ({
  acquireSoloLock: () => Promise.resolve('held'),
  releaseSoloLock: () => undefined,
  requestSoloTakeover: () => Promise.resolve(),
}))

vi.mock('../tabs/tabActions', () => ({
  loadSoloDocs: () =>
    Promise.resolve({
      load: () => Promise.resolve(),
      closeAll: () => undefined,
      clear: () => Promise.resolve(),
    }),
  tabText: () => '',
}))

vi.mock('../invites', () => ({ hasPendingJoin: () => false }))

vi.mock('../session', () => ({
  startSession: () => undefined,
  stopSession: () => undefined,
  createRoom: () => undefined,
  leaveRoom: () => undefined,
}))

const tab = (id: string, title: string): TabMeta => ({
  id,
  title,
  language: 'typescript',
  ownerId: 'solo-local-owner',
  createdAt: 1,
})

const A = tab('01HZX0000000000000000000AA', 'a.ts')
const B = tab('01HZX0000000000000000000BB', 'b.ts')
const C = tab('01HZX0000000000000000000CC', 'c.ts')

beforeEach(() => {
  leaveSolo()
  globalThis.indexedDB = new IDBFactory()
  useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  h.toastError.mockClear()
})

afterEach(() => {
  leaveSolo()
  vi.restoreAllMocks()
})

describe('saving the solo tab list', () => {
  it('writes each change within the change itself', async () => {
    await enterSolo()
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')

    useTabs.setState({ tabs: [A], activeId: A.id })
    // No await in between: the write is already on its way to the database.
    expect(put).toHaveBeenCalledOnce()
    expect(put).toHaveBeenLastCalledWith({ tabs: [A], activeId: A.id }, 'workspace')

    useTabs.setState({ tabs: [A, B], activeId: B.id })
    expect(put).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenLastCalledWith({ tabs: [A, B], activeId: B.id }, 'workspace')
  })

  it('stores the last of several quick changes, even when solo is left right away', async () => {
    useTabs.setState({ tabs: [], activeId: null })
    await enterSolo()
    useTabs.setState({ tabs: [A, B], activeId: A.id })
    await vi.waitFor(async () => expect((await loadSoloMeta()).tabs).toHaveLength(2))

    // Close a tab, make another and rename it, then leave (a reload) at once.
    useTabs.setState({ tabs: [B], activeId: B.id })
    useTabs.setState({ tabs: [B, C], activeId: C.id })
    useTabs.setState({ tabs: [B, { ...C, title: 'renamed.ts' }], activeId: C.id })
    leaveSolo()

    // Read through another connection, as the next page load does.
    expect(await loadSoloMeta()).toEqual({
      tabs: [B, { ...C, title: 'renamed.ts' }],
      activeId: C.id,
    })
  })

  it('a write that cannot be made says so, and does not break the change', async () => {
    await enterSolo()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Not cloneable', 'DataCloneError')
    })
    expect(() => {
      useTabs.setState({ tabs: [A], activeId: A.id })
    }).not.toThrow()
    expect(useTabs.getState().tabs).toEqual([A])
    await vi.waitFor(() =>
      expect(h.toastError).toHaveBeenCalledWith(expect.any(String), { id: 'solo-save' }),
    )
  })

  it('opens the database again when the browser closes it, and stores the current list', async () => {
    const open = vi.spyOn(indexedDB, 'open')
    await enterSolo()
    useTabs.setState({ tabs: [A], activeId: A.id })
    const db = (open.mock.results.at(-1)!.value as IDBOpenDBRequest).result

    // Site data cleared while solo is open: the browser closes the connection.
    db.close()
    db.onclose?.call(db, new Event('close'))
    useTabs.setState({ tabs: [A, B], activeId: B.id })

    expect(await soloTabCount()).toBe(2)
    expect(await loadSoloMeta()).toEqual({ tabs: [A, B], activeId: B.id })
    // Saving goes on with the new connection.
    useTabs.setState({ tabs: [A, B, C], activeId: C.id })
    expect(await soloTabCount()).toBe(3)
  })
})
