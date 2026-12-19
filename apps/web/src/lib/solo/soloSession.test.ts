import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { enterSolo, leaveSolo } from './soloSession'
import type { SoloMeta } from './soloMeta'

// What happens, in order: the session must stop writing before it lets the workspace go.
const h = vi.hoisted(() => ({
  events: [] as string[],
  /** What `acquireSoloLock` answers: 'held' or 'busy'. */
  lock: 'held',
  onLost: null as (() => void) | null,
  released: [] as Promise<unknown>[],
  saves: [] as { meta: SoloMeta; finish: () => void }[],
}))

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
    return Promise.resolve({ tabs: [], activeId: null })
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
    }),
}))

const TAB = {
  id: '01HZX0000000000000000000AA',
  title: 'a.ts',
  language: 'typescript',
  ownerId: 'solo-local-owner',
  locked: false,
  createdAt: 1,
} as never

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
