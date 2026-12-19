import 'fake-indexeddb/auto'
import type { TabMeta } from '@codehop/shared'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { SOLO_OWNER_ID, clearSoloMeta, loadSoloMeta, saveSoloMeta } from './soloMeta'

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

describe('soloMeta', () => {
  it('loads an empty workspace when nothing is stored', async () => {
    expect(await loadSoloMeta()).toEqual({ tabs: [], activeId: null })
  })

  it('saves and loads tabs in order with the active tab', async () => {
    const meta = { tabs: [tab(A, 'a.ts'), tab(B, 'b.ts')], activeId: B }
    await saveSoloMeta(meta)
    expect(await loadSoloMeta()).toEqual(meta)
  })

  it('drops stored tabs that are no longer valid', async () => {
    const bad = { ...tab(B, 'b.ts'), language: 'not-a-language' } as unknown as TabMeta
    await saveSoloMeta({ tabs: [tab(A, 'a.ts'), bad], activeId: B })
    // The active tab was dropped, so the first remaining tab becomes active.
    expect(await loadSoloMeta()).toEqual({ tabs: [tab(A, 'a.ts')], activeId: A })
  })

  it('has no active tab when every stored tab is invalid', async () => {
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
