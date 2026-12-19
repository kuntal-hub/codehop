import type { TabMeta } from '@codehop/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { discardSolo, enterSolo, leaveSolo } from './soloSession'
import type { SoloMeta } from './soloMeta'

// What happens, in order: the session must stop writing before it lets the workspace go.
const h = vi.hoisted(() => ({
  events: [] as string[],
  /** What `acquireSoloLock` answers: 'held' or 'busy'. */
  lock: 'held',
  onLost: null as (() => void) | null,
  released: [] as Promise<unknown>[],
  saves: [] as { meta: SoloMeta; finish: () => void }[],
  /** The tab ids the stored workspace lists. */
  stored: [] as string[],
  clearMetaFails: false,
  clearDocsFails: false,
  cleared: [] as string[][],
  toastError: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: h.toastError } }))

vi.mock('./soloLock', () => ({
  acquireSoloLock: (onLost: () => void) => {
    h.events.push('acquire')
    h.onLost = onLost
    return Promise.resolve(h.lock)
  },
  releaseSoloLock: (after: Promise<unknown> = Promise.resolve()) => {
    h.events.push('release')
    h.released.push(after)
  },
  requestSoloTakeover: () => Promise.resolve(),
}))

vi.mock('./soloMeta', () => ({
  loadSoloMeta: () => {
    h.events.push('read meta')
    return Promise.resolve({ tabs: h.stored.map((id) => ({ ...TAB, id })), activeId: null })
  },
  clearSoloMeta: () => {
    h.events.push('clear meta')
    return h.clearMetaFails ? Promise.reject(new Error('idb')) : Promise.resolve()
  },
  saveSoloMeta: (meta: SoloMeta) => {
    h.events.push('save')
    return new Promise<void>((resolve) => {
      h.saves.push({ meta, finish: resolve })
    })
  },
}))

vi.mock('../tabs/tabActions', () => ({
  loadSoloDocs: () =>
    Promise.resolve({
      load: () => {
        h.events.push('read docs')
        return Promise.resolve()
      },
      closeAll: () => {
        h.events.push('close docs')
      },
      clear: (ids: string[]) => {
        h.events.push('clear docs')
        h.cleared.push(ids)
        return h.clearDocsFails ? Promise.reject(new Error('idb')) : Promise.resolve()
      },
    }),
}))

const TAB: TabMeta = {
  id: '01HZX0000000000000000000AA',
  title: 'a.ts',
  language: 'typescript',
  ownerId: 'solo-local-owner',
  createdAt: 1,
}

/** Whether `p` has settled (after the microtasks queued so far). */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false
  void p.then(
    () => (done = true),
    () => (done = true),
  )
  await new Promise((r) => setTimeout(r, 0))
  return done
}

beforeEach(() => {
  leaveSolo()
  // Saves left waiting by a test would hold up the next test's saves.
  for (const save of h.saves) save.finish()
  h.events.length = 0
  h.lock = 'held'
  h.onLost = null
  h.released.length = 0
  h.saves.length = 0
  h.stored = []
  h.clearMetaFails = false
  h.clearDocsFails = false
  h.cleared.length = 0
  h.toastError.mockClear()
})

describe('soloSession and the one-tab lock', () => {
  it('reads nothing when another tab has the workspace', async () => {
    h.lock = 'busy'
    expect(await enterSolo()).toBe('busy')
    expect(h.events).toEqual(['acquire'])
    expect(useWorkspace.getState().mode).toBe('room')
  })

  it('reads the workspace only once the lock is held', async () => {
    expect(await enterSolo()).toBe('ok')
    expect(h.events).toEqual(['acquire', 'read meta', 'read docs'])
    expect(useWorkspace.getState().mode).toBe('solo')
  })

  it('leaving stops writing, then lets go once the last save has finished', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: null })
    await vi.waitFor(() => expect(h.saves).toHaveLength(1))
    h.events.length = 0

    leaveSolo()
    expect(h.events).toEqual(['close docs', 'release'])
    // The cleared tab list is not saved over the stored one.
    expect(h.saves).toHaveLength(1)
    const [after] = h.released
    expect(await settled(after!)).toBe(false)
    h.saves[0]!.finish()
    expect(await settled(after!)).toBe(true)
  })

  it('losing the workspace closes it here before the page is told', async () => {
    const onLost = vi.fn(() => {
      h.events.push('told')
      expect(useWorkspace.getState().mode).toBe('room')
      expect(useTabs.getState().tabs).toEqual([])
    })
    await enterSolo(onLost)
    useTabs.setState({ tabs: [TAB], activeId: null })
    h.events.length = 0

    h.onLost!()
    expect(h.events).toEqual(['close docs', 'release', 'told'])
    expect(onLost).toHaveBeenCalledOnce()
  })

  describe('discarding', () => {
    const OTHER = '01HZX0000000000000000000BB'

    it('waits for a queued save, so the old tab list cannot come back', async () => {
      await enterSolo()
      useTabs.setState({ tabs: [TAB], activeId: null })
      await vi.waitFor(() => expect(h.saves).toHaveLength(1))
      h.events.length = 0

      const done = discardSolo()
      expect(await settled(done)).toBe(false)
      expect(h.events).not.toContain('clear meta')
      h.saves[0]!.finish()
      await done
      // Last: the stored list is cleared after the save, and nothing saves over it.
      expect(h.events).toEqual(['read meta', 'clear meta', 'close docs', 'clear docs'])
      expect(h.saves).toHaveLength(1)
      expect(useTabs.getState().tabs).toEqual([])
    })

    it('clears the documents of every stored tab and every open one', async () => {
      h.stored = [TAB.id, OTHER]
      await enterSolo()
      const added = '01HZX0000000000000000000CC'
      useTabs.setState({ tabs: [{ ...TAB, id: added }], activeId: added })
      await vi.waitFor(() => expect(h.saves).toHaveLength(1))
      h.saves[0]!.finish()

      await discardSolo()
      expect(h.cleared).toHaveLength(1)
      expect([...h.cleared[0]!].sort()).toEqual([TAB.id, OTHER, added].sort())
    })

    it('stays in solo with the workspace held, and saves new tabs again', async () => {
      await enterSolo()
      useTabs.setState({ tabs: [TAB], activeId: TAB.id })
      await vi.waitFor(() => expect(h.saves).toHaveLength(1))
      h.saves[0]!.finish()
      h.events.length = 0

      await discardSolo()
      expect(h.events).not.toContain('release')
      expect(useWorkspace.getState().mode).toBe('solo')
      expect(useTabs.getState()).toMatchObject({ tabs: [], activeId: null })
      expect(h.saves).toHaveLength(1)

      useTabs.setState({ tabs: [TAB], activeId: TAB.id })
      await vi.waitFor(() => expect(h.saves).toHaveLength(2))
      expect(h.saves[1]!.meta.tabs).toHaveLength(1)
    })

    it('says so and changes nothing when the stored list cannot be cleared', async () => {
      await enterSolo()
      useTabs.setState({ tabs: [TAB], activeId: TAB.id })
      await vi.waitFor(() => expect(h.saves).toHaveLength(1))
      h.saves[0]!.finish()
      h.clearMetaFails = true
      h.events.length = 0

      await discardSolo()
      expect(h.toastError).toHaveBeenCalledOnce()
      expect(h.events).not.toContain('close docs')
      expect(h.events).not.toContain('clear docs')
      expect(useTabs.getState().tabs).toEqual([TAB])
      expect(useWorkspace.getState().mode).toBe('solo')
      // Still saving: the session is as it was (and what changed meanwhile is stored).
      await vi.waitFor(() => expect(h.saves).toHaveLength(2))
      expect(h.saves[1]!.meta.tabs).toEqual([TAB])
      h.saves[1]!.finish()
      useTabs.setState({ activeId: null })
      await vi.waitFor(() => expect(h.saves).toHaveLength(3))
    })

    it('says so when a tab document cannot be deleted', async () => {
      await enterSolo()
      useTabs.setState({ tabs: [TAB], activeId: TAB.id })
      await vi.waitFor(() => expect(h.saves).toHaveLength(1))
      h.saves[0]!.finish()
      h.clearDocsFails = true

      await discardSolo()
      expect(h.toastError).toHaveBeenCalledOnce()
      expect(useTabs.getState().tabs).toEqual([])
    })

    it('does nothing outside solo', async () => {
      await discardSolo()
      expect(h.events).toEqual([])
    })
  })

  it('a lost lock from an earlier session does nothing', async () => {
    await enterSolo()
    const earlier = h.onLost!
    leaveSolo()
    const onLost = vi.fn()
    await enterSolo(onLost)
    h.events.length = 0

    earlier()
    expect(h.events).toEqual([])
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(onLost).not.toHaveBeenCalled()
  })
})
