import { roomExportSchema, type RoomExport, type TabMeta } from '@codehop/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnection } from '@/store/connection'
import { EMPTY_ROOM, useRoom } from '@/store/room'
import type { RoomInfo } from '@/store/roomModel'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import {
  cancelSoloShare,
  discardSolo,
  enterSolo,
  leaveSolo,
  shareSoloAsRoom,
  soloRoomExport,
  soloShareCheck,
  type ShareResult,
} from './soloSession'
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
  /** Each tab's text, by tab id. */
  texts: new Map<string, string>(),
  /** What `createRoom` was given. */
  created: [] as { settings: unknown; job: { data: RoomExport; includeChat: boolean } }[],
  /** An invite (or a person's room) this tab asked to join is on its way. */
  pendingJoin: false,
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

vi.mock('./soloMeta', () => {
  const load = () => {
    h.events.push('read meta')
    return Promise.resolve({ tabs: h.stored.map((id) => ({ ...TAB, id })), activeId: null })
  }
  return {
    loadSoloMeta: load,
    openSoloMetaStore: () => {
      h.events.push('open meta')
      return Promise.resolve({
        load,
        save: (meta: SoloMeta) => {
          h.events.push('save')
          return new Promise<void>((resolve) => {
            h.saves.push({ meta, finish: resolve })
          })
        },
        clear: () => {
          h.events.push('clear meta')
          return h.clearMetaFails ? Promise.reject(new Error('idb')) : Promise.resolve()
        },
        close: () => {
          h.events.push('close meta')
        },
      })
    },
  }
})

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
  tabText: (id: string) => h.texts.get(id) ?? '',
}))

vi.mock('../invites', () => ({ hasPendingJoin: () => h.pendingJoin }))

vi.mock('../session', async () => {
  // As the real ones do: asking for a room records the intent, leaving clears the room.
  const { EMPTY_ROOM, useRoom } = await import('@/store/room')
  return {
    startSession: () => {
      h.events.push('start session')
    },
    stopSession: () => {
      h.events.push('stop session')
    },
    createRoom: (settings: unknown, job: { data: RoomExport; includeChat: boolean }) => {
      h.events.push('create room')
      h.created.push({ settings, job })
      useRoom.setState({ ...EMPTY_ROOM, intent: { kind: 'create', settings: {} } })
    },
    leaveRoom: () => {
      h.events.push('leave room')
      useRoom.setState({ ...EMPTY_ROOM })
    },
  }
})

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
  h.texts = new Map()
  h.created.length = 0
  h.pendingJoin = false
  useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  useRoom.setState({ ...EMPTY_ROOM })
  useConnection.setState({ status: 'connecting' })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('soloSession and the one-tab lock', () => {
  it('reads nothing when another tab has the workspace', async () => {
    h.lock = 'busy'
    expect(await enterSolo()).toBe('busy')
    expect(h.events).toEqual(['stop session', 'acquire'])
    expect(useWorkspace.getState().mode).toBe('room')
  })

  it('reads the workspace only once the lock is held', async () => {
    expect(await enterSolo()).toBe('ok')
    expect(h.events).toEqual(['stop session', 'acquire', 'open meta', 'read meta', 'read docs'])
    expect(useWorkspace.getState().mode).toBe('solo')
  })

  it('leaving stops writing, then lets go once the last save has finished', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: null })
    await vi.waitFor(() => expect(h.saves).toHaveLength(1))
    h.events.length = 0

    leaveSolo()
    expect(h.events).toEqual(['close meta', 'close docs', 'release'])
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
    expect(h.events).toEqual(['close meta', 'close docs', 'release', 'told'])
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

const ROOM_INFO: RoomInfo = {
  code: 'K7Q4MX',
  createdAt: 1,
  hostMemberId: 'member-0000000001',
  settings: { maxParticipants: 10, joinMode: 'auto', exportPolicy: { mode: 'all', allowed: [] } },
  you: 'member-0000000001',
  viewerRole: 'host',
}

describe('entering solo', () => {
  it('leaves a room that is still joined, so its tabs cannot reach the solo list', async () => {
    useRoom.setState({ info: ROOM_INFO })
    await enterSolo()
    expect(h.events.slice(0, 2)).toEqual(['leave room', 'stop session'])
  })

  it('contacts no server when no room is joined', async () => {
    await enterSolo()
    expect(h.events).not.toContain('leave room')
  })

  it('stops the server session (socket, presence, heartbeat) before anything else', async () => {
    await enterSolo()
    expect(h.events[0]).toBe('stop session')
    // Also when another tab has the workspace: that page is solo too.
    leaveSolo()
    h.events.length = 0
    h.lock = 'busy'
    await enterSolo()
    expect(h.events).toEqual(['stop session', 'acquire'])
  })
})

describe('a room joined while solo is open', () => {
  const ROOM_TAB: TabMeta = { ...TAB, id: '01HZX0000000000000000000RR', ownerId: 'm' }

  async function soloWithSavedTab(): Promise<void> {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    await vi.waitFor(() => expect(h.saves).toHaveLength(1))
    h.saves[0]!.finish()
    h.events.length = 0
  }

  it('ends solo before the room fills the tab list (an invite accepted from /solo)', async () => {
    await soloWithSavedTab()
    h.pendingJoin = true

    let modeWhenJoined = ''
    const unsubscribe = useRoom.subscribe((s) => {
      if (s.info) modeWhenJoined = useWorkspace.getState().mode
    })
    // `room:joined`: the room is set first, then its tabs arrive.
    useRoom.setState({ intent: { kind: 'join', code: ROOM_INFO.code }, info: ROOM_INFO })
    unsubscribe()
    expect(modeWhenJoined).toBe('room')
    expect(h.events).toEqual(['close meta', 'close docs', 'release'])
    useTabs.setState({ tabs: [ROOM_TAB], activeId: ROOM_TAB.id })

    // The room keeps its tabs, and none of them is saved as the solo list.
    leaveSolo()
    expect(useTabs.getState().tabs).toEqual([ROOM_TAB])
    await new Promise((r) => setTimeout(r, 0))
    expect(h.saves).toHaveLength(1)
  })

  it('ends solo when a room this tab asked for is joined', async () => {
    await soloWithSavedTab()
    useRoom.setState({ intent: { kind: 'join', code: ROOM_INFO.code } })
    useRoom.setState({ info: ROOM_INFO })
    expect(useWorkspace.getState().mode).toBe('room')
  })

  it('stays solo for a room nobody asked for any more (a create still in flight when left)', async () => {
    await soloWithSavedTab()
    useRoom.setState({ info: ROOM_INFO })
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(useTabs.getState().tabs).toEqual([TAB])
    expect(h.events).toEqual([])
  })

  it('ends solo for a room asked for after another one was left in the store', async () => {
    await soloWithSavedTab()
    // A room nobody asked for any more: solo stays, and its info stays in the store.
    useRoom.setState({ info: ROOM_INFO })
    expect(useWorkspace.getState().mode).toBe('solo')
    // Then an invite accepted here is joined: that room is ours, and solo ends.
    h.pendingJoin = true
    useRoom.setState({
      intent: { kind: 'join', code: 'Z9Z9Z9' },
      info: { ...ROOM_INFO, code: 'Z9Z9Z9' },
    })
    expect(useWorkspace.getState().mode).toBe('room')
  })

  it('stops watching once solo is left', async () => {
    await soloWithSavedTab()
    leaveSolo()
    useTabs.setState({ tabs: [ROOM_TAB], activeId: ROOM_TAB.id })
    h.pendingJoin = true
    useRoom.setState({ intent: { kind: 'join', code: ROOM_INFO.code }, info: ROOM_INFO })
    expect(useTabs.getState().tabs).toEqual([ROOM_TAB])
  })
})

describe('a share in progress when solo is left', () => {
  it('ends without a room and without going anywhere', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    useConnection.setState({ status: 'connected' })
    const onJoined = vi.fn()
    h.events.length = 0

    const sharing = shareSoloAsRoom(onJoined)
    await vi.waitFor(() => expect(h.created).toHaveLength(1))
    // Back to home (the solo page unmounts) before the server answers.
    leaveSolo()
    expect(await sharing).toEqual({ ok: false, message: null })
    // The page solo was left for (home, a room) uses the session: it keeps running.
    expect(h.events).not.toContain('stop session')

    // The answer still arrives, even into a new solo session: nobody is sent to that room.
    await enterSolo()
    useRoom.setState({ info: ROOM_INFO })
    expect(onJoined).not.toHaveBeenCalled()
    expect(useWorkspace.getState().mode).toBe('solo')
  })
})
describe('share as room', () => {
  const B: TabMeta = {
    ...TAB,
    id: '01HZX0000000000000000000BB',
    title: 'b.md',
    language: 'markdown',
  }

  it('refuses the first tab over 1 MB, by UTF-8 bytes', () => {
    expect(
      soloShareCheck([
        { title: 'a.ts', content: 'let a = 1' },
        { title: 'big.log', content: 'x'.repeat(1024 * 1024 + 1) },
        { title: 'huge.log', content: 'x'.repeat(2 * 1024 * 1024) },
      ]),
    ).toBe("big.log is larger than 1 MB; rooms can't hold it.")
    // 2 bytes each in UTF-8: over 1 MB with fewer than 1 M characters.
    expect(soloShareCheck([{ title: 'e.txt', content: 'é'.repeat(512 * 1024 + 1) }])).toBe(
      "e.txt is larger than 1 MB; rooms can't hold it.",
    )
    expect(
      soloShareCheck([
        { title: 'a.ts', content: 'let a = 1' },
        { title: 'full.txt', content: 'x'.repeat(1024 * 1024) },
      ]),
    ).toBeNull()
    expect(soloShareCheck([])).toBeNull()
  })

  it('exports the tabs in order as a valid room export without chat', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB, B], activeId: B.id })
    h.texts = new Map([
      [TAB.id, 'let a = 1'],
      [B.id, '# B'],
    ])

    const data = soloRoomExport(Date.UTC(2026, 11, 19))
    expect(roomExportSchema.safeParse(data).success).toBe(true)
    expect(data.tabs).toEqual([
      { title: 'a.ts', language: 'typescript', content: 'let a = 1' },
      { title: 'b.md', language: 'markdown', content: '# B' },
    ])
    expect(data.messages).toEqual([])
    expect(data.exportedAt).toBe('2026-12-19T00:00:00.000Z')
    expect(data.settings).toMatchObject({ maxParticipants: 10, joinMode: 'auto' })
  })

  it('leaves solo the moment the room is joined, before the room fills the tab list', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB, B], activeId: TAB.id })
    h.texts = new Map([
      [TAB.id, 'let a = 1'],
      [B.id, '# B'],
    ])
    await vi.waitFor(() => expect(h.saves).toHaveLength(1))
    h.saves[0]!.finish()
    useConnection.setState({ status: 'connected' })
    h.events.length = 0

    const onJoined = vi.fn(() => {
      h.events.push('joined')
    })
    const sharing = shareSoloAsRoom(onJoined)
    await vi.waitFor(() => expect(h.created).toHaveLength(1))
    expect(h.events).toEqual(['start session', 'create room'])
    expect(h.created[0]!.job.includeChat).toBe(false)
    expect(h.created[0]!.job.data.tabs.map((t) => t.content)).toEqual(['let a = 1', '# B'])
    // Still solo while the server creates the room.
    expect(useWorkspace.getState().mode).toBe('solo')

    // The server answers: the room is joined, then its tabs arrive (as `room:joined` does).
    let modeWhenJoined = ''
    const unsubscribe = useRoom.subscribe((s) => {
      if (s.info) modeWhenJoined = useWorkspace.getState().mode
    })
    useRoom.setState({ info: ROOM_INFO })
    unsubscribe()
    expect(modeWhenJoined).toBe('room')
    expect(h.events).toEqual([
      'start session',
      'create room',
      'close meta',
      'close docs',
      'release',
      'joined',
    ])
    expect(onJoined).toHaveBeenCalledWith('K7Q4MX')
    const roomTab: TabMeta = { ...TAB, id: '01HZX0000000000000000000CC', ownerId: 'm' }
    useTabs.setState({ tabs: [roomTab], activeId: roomTab.id })

    expect(await sharing).toEqual({ ok: true, code: 'K7Q4MX' })
    // The solo page unmounting afterwards leaves the room's tabs alone.
    leaveSolo()
    expect(useTabs.getState().tabs).toEqual([roomTab])
    // Nothing of the room was saved as the solo tab list.
    await new Promise((r) => setTimeout(r, 0))
    expect(h.saves).toHaveLength(1)
  })

  it('refuses a tab over 1 MB without contacting the server', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB, B], activeId: TAB.id })
    h.texts = new Map([[B.id, 'x'.repeat(1024 * 1024 + 1)]])
    h.events.length = 0

    expect(await shareSoloAsRoom(vi.fn())).toEqual({
      ok: false,
      message: "b.md is larger than 1 MB; rooms can't hold it.",
    })
    expect(h.events.filter((e) => e !== 'save')).toEqual([])
    expect(useWorkspace.getState().mode).toBe('solo')
  })

  it('gives up after 10 s without a connection, and nothing changes', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    vi.useFakeTimers()
    h.events.length = 0

    const sharing = shareSoloAsRoom(vi.fn())
    await vi.advanceTimersByTimeAsync(9_000)
    expect(h.created).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await sharing).toEqual({
      ok: false,
      message: "Can't reach the server. Try again when you're online.",
    })
    expect(h.events.filter((e) => e !== 'save')).toEqual(['start session', 'stop session'])
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(useTabs.getState().tabs).toEqual([TAB])
  })

  it('creates the room once connected', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    vi.useFakeTimers()

    void shareSoloAsRoom(vi.fn())
    await vi.advanceTimersByTimeAsync(3_000)
    expect(h.created).toHaveLength(0)
    useConnection.setState({ status: 'connected' })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.created).toHaveLength(1)
  })

  it('asks for the room only after the connection has handled its welcome', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    void shareSoloAsRoom(vi.fn())
    // The status turns `connected` before the welcome is handled, and the welcome handler runs
    // any room intent already set: asking now would ask twice.
    useConnection.setState({ status: 'connected' })
    expect(h.created).toHaveLength(0)
    await Promise.resolve()
    expect(h.created).toHaveLength(1)
  })

  it('creates no room once solo was left meanwhile', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })

    const sharing = shareSoloAsRoom(vi.fn())
    leaveSolo()
    useConnection.setState({ status: 'connected' })
    expect(await sharing).toEqual({ ok: false, message: null })
    expect(h.created).toHaveLength(0)
  })

  it('stays in solo and says why when the room cannot be created', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    useConnection.setState({ status: 'connected' })

    const sharing = shareSoloAsRoom(vi.fn())
    await vi.waitFor(() => expect(h.created).toHaveLength(1))
    h.events.length = 0
    useRoom.setState({ ...EMPTY_ROOM, error: { code: 'server_full', message: 'Server is full.' } })
    expect(await sharing).toEqual({ ok: false, message: 'Server is full.' })
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(useTabs.getState().tabs).toEqual([TAB])
    // Back to solo without the server: no room to leave, the session stops again.
    expect(h.events).toEqual(['stop session'])
  })

  /** A share whose room has been asked for (the server has not answered yet). */
  async function shareAsked(fakeTimers = false): Promise<{
    sharing: Promise<ShareResult>
    onJoined: ReturnType<typeof vi.fn>
  }> {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    useConnection.setState({ status: 'connected' })
    const onJoined = vi.fn()
    if (fakeTimers) vi.useFakeTimers()
    const sharing = shareSoloAsRoom(onJoined)
    await vi.waitFor(() => expect(h.created).toHaveLength(1))
    h.events.length = 0
    return { sharing, onJoined }
  }

  it('can be cancelled once the room is asked for: the room is left, nothing changes', async () => {
    const { sharing, onJoined } = await shareAsked()
    cancelSoloShare()
    expect(await sharing).toEqual({ ok: false, message: null })
    expect(h.events).toEqual(['leave room', 'stop session'])
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(useTabs.getState().tabs).toEqual([TAB])

    // A late answer goes nowhere.
    useRoom.setState({ info: ROOM_INFO })
    expect(onJoined).not.toHaveBeenCalled()
    expect(useWorkspace.getState().mode).toBe('solo')
  })

  it('can be cancelled while it waits for the server: no room is asked for', async () => {
    await enterSolo()
    useTabs.setState({ tabs: [TAB], activeId: TAB.id })
    h.events.length = 0
    const sharing = shareSoloAsRoom(vi.fn())
    cancelSoloShare()
    expect(await sharing).toEqual({ ok: false, message: null })
    useConnection.setState({ status: 'connected' })
    await new Promise((r) => setTimeout(r, 0))
    expect(h.created).toHaveLength(0)
    expect(h.events).toEqual(['start session', 'stop session'])
    expect(useWorkspace.getState().mode).toBe('solo')
  })

  it('gives up when the room does not come within 20 s, and says so', async () => {
    const { sharing, onJoined } = await shareAsked(true)
    await vi.advanceTimersByTimeAsync(19_000)
    expect(h.events).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await sharing).toEqual({
      ok: false,
      message: "The server didn't create the room in time. Try again.",
    })
    expect(h.events).toEqual(['leave room', 'stop session'])
    useRoom.setState({ info: ROOM_INFO })
    expect(onJoined).not.toHaveBeenCalled()
    expect(useWorkspace.getState().mode).toBe('solo')
    expect(useTabs.getState().tabs).toEqual([TAB])
  })

  it('a room that comes in time ends the wait (no later timeout, no stop)', async () => {
    const { sharing } = await shareAsked(true)
    useRoom.setState({ info: ROOM_INFO })
    expect(await sharing).toEqual({ ok: true, code: ROOM_INFO.code })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.events).not.toContain('stop session')
    expect(h.events).not.toContain('leave room')
  })
})
