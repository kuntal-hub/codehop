import type { RoomView, TabMeta } from '@codehop/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { onTabClosed, onTabCreated, onTabsJoined, onTabUpdated, resetTabs } from './tabActions'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }))
// No server here: the room's connection and collab layer are never reached.
vi.mock('../connection', () => ({ control: { send: vi.fn(() => false), isReady: false } }))
vi.mock('../collab/collab', () => ({
  collab: { sync: vi.fn(), leave: vi.fn(), subscribe: vi.fn(), get: vi.fn() },
}))

const SOLO_TAB: TabMeta = {
  id: '01HZX0000000000000000000AA',
  title: 'a.ts',
  language: 'typescript',
  ownerId: 'solo-local-owner',
  createdAt: 1,
}

const ROOM_TAB: TabMeta = {
  id: '01HZX0000000000000000000RR',
  title: 'room.py',
  language: 'python',
  ownerId: 'member-0000000002',
  createdAt: 2,
}

describe('room tab events while the solo workspace is open', () => {
  beforeEach(() => {
    useWorkspace.setState({ mode: 'solo' })
    useTabs.setState({ tabs: [SOLO_TAB], activeId: SOLO_TAB.id, newFileIn: null })
  })

  // A room still joined in the background must never change (and so save over) the solo tabs.
  it('changes nothing in the solo tab list', () => {
    onTabsJoined({ tabs: [ROOM_TAB] } as unknown as RoomView)
    onTabCreated(ROOM_TAB)
    onTabUpdated({ ...SOLO_TAB, title: 'renamed.ts' })
    onTabClosed(SOLO_TAB.id)
    resetTabs()

    expect(useTabs.getState()).toMatchObject({ tabs: [SOLO_TAB], activeId: SOLO_TAB.id })
  })
})

describe('room tab events in a room', () => {
  beforeEach(() => {
    useWorkspace.setState({ mode: 'room' })
    useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  })

  it('still fill and empty the tab list', () => {
    onTabCreated(ROOM_TAB)
    expect(useTabs.getState().tabs).toEqual([ROOM_TAB])
    resetTabs()
    expect(useTabs.getState().tabs).toEqual([])
  })
})
