import {
  DEFAULT_ROOM_SETTINGS,
  type ChatMessage,
  type ClientMessage,
  type ServerMessage,
} from '@codehop/shared'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import { useConnection } from '@/store/connection'
import { usePeople } from '@/store/people'
import type { Person } from '@/store/peopleModel'
import { useRoom } from '@/store/room'
import type { ConnectionStatus } from './control/ControlClient'

/*
 * The server session: started by the home, join-link and room pages, stopped by solo (which must
 * not contact the server) and started again when a page needs it.
 */

const h = vi.hoisted(() => {
  const statusFns = new Set<(s: ConnectionStatus) => void>()
  const messageFns = new Set<(m: ServerMessage) => void>()
  const sent: ClientMessage[] = []
  let running = false
  const control = {
    starts: 0,
    stops: 0,
    get isReady() {
      return running
    },
    start() {
      if (running) return
      running = true
      this.starts++
      for (const fn of statusFns) fn('connecting')
    },
    stop() {
      running = false
      this.stops++
      for (const fn of statusFns) fn('disconnected')
    },
    send(msg: ClientMessage) {
      if (!running) return false
      sent.push(msg)
      return true
    },
    onStatus(fn: (s: ConnectionStatus) => void) {
      statusFns.add(fn)
      return () => statusFns.delete(fn)
    },
    onMessage(fn: (m: ServerMessage) => void) {
      messageFns.add(fn)
      return () => messageFns.delete(fn)
    },
  }
  /** Connects: the server's welcome arrives. */
  const welcome = () => {
    for (const fn of statusFns) fn('connected')
    for (const fn of messageFns) {
      fn({
        type: 'welcome',
        bootId: 'boot-1',
        uptimeSec: 100,
        restoreWindowSec: 60,
        publicId: '00000000-0000-4000-8000-000000000000',
      })
    }
  }
  return { statusFns, messageFns, sent, control, welcome }
})

vi.mock('./connection', () => ({ control: h.control }))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
}))

/** A document and window to listen on (the tests run without a DOM). */
class FakeTarget extends EventTarget {
  listeners = new Map<string, number>()
  visibilityState: 'visible' | 'hidden' = 'visible'
  matchMedia = () => ({ matches: false, addEventListener: () => undefined })
  location = { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost:4173' }
  override addEventListener(type: string, fn: EventListenerOrEventListenerObject | null): void {
    this.listeners.set(type, (this.listeners.get(type) ?? 0) + 1)
    super.addEventListener(type, fn)
  }
  override removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null): void {
    this.listeners.set(type, (this.listeners.get(type) ?? 0) - 1)
    super.removeEventListener(type, fn)
  }
}

const fakeDocument = new FakeTarget()
const fakeWindow = new FakeTarget()
const fetchMock = vi.fn(() => Promise.resolve(new Response()))
vi.stubGlobal('document', fakeDocument)
vi.stubGlobal('window', fakeWindow)
vi.stubGlobal('fetch', fetchMock)

const { startSession, stopSession } = await import('./session')
// Loaded after the stubs above: it reads `window` when it is imported.
const { holdFile, releaseAllFiles } = await import('./files/transfers')

const PERSON: Person = {
  publicId: '11111111-1111-4111-8111-111111111111',
  name: 'Ana',
  hostedMe: true,
  joinedMine: false,
  firstMet: 1,
  lastTogether: 1,
}

function sentOf(type: ClientMessage['type']): ClientMessage[] {
  return h.sent.filter((m) => m.type === type)
}

beforeEach(() => {
  vi.useFakeTimers()
  h.sent.length = 0
  h.control.starts = 0
  h.control.stops = 0
  fetchMock.mockClear()
  fakeDocument.visibilityState = 'visible'
})

afterEach(() => {
  stopSession()
  vi.useRealTimers()
})

describe('the server session', () => {
  it('starts once while it is running', () => {
    startSession()
    const listeners = h.statusFns.size
    startSession()
    expect(h.control.starts).toBe(1)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(h.statusFns.size).toBe(listeners)
    expect(h.messageFns.size).toBe(1)
  })

  it('stops the socket, presence and the heartbeat, and leaves nothing listening', () => {
    const storageBefore = fakeWindow.listeners.get('storage') ?? 0
    startSession()
    h.welcome()
    expect(sentOf('presence:sync')).toHaveLength(1)
    vi.advanceTimersByTime(4 * 60_000)
    expect(sentOf('heartbeat')).toHaveLength(1)

    stopSession()
    expect(h.control.stops).toBe(1)
    expect(useConnection.getState().status).toBe('disconnected')
    expect(h.statusFns.size).toBe(0)
    expect(h.messageFns.size).toBe(0)
    expect(fakeDocument.listeners.get('visibilitychange')).toBe(0)
    expect(fakeWindow.listeners.get('storage')).toBe(storageBefore)

    // Nothing is sent or reconnected any more: no heartbeat, no presence, no resume when shown.
    h.sent.length = 0
    vi.advanceTimersByTime(30 * 60_000)
    usePeople.setState({ people: [PERSON] })
    fakeDocument.dispatchEvent(new Event('visibilitychange'))
    expect(h.sent).toEqual([])
    expect(h.control.starts).toBe(1)
  })

  it('does nothing when stopped while not running', () => {
    stopSession()
    stopSession()
    expect(h.control.stops).toBe(0)
  })

  it('starts again after a stop, exactly once', () => {
    const storageBefore = fakeWindow.listeners.get('storage') ?? 0
    startSession()
    stopSession()
    startSession()
    startSession()
    expect(h.control.starts).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fakeDocument.listeners.get('visibilitychange')).toBe(1)
    // Two follow other tabs: the people list and the cleared chats.
    expect(fakeWindow.listeners.get('storage')).toBe(storageBefore + 2)
    expect(h.messageFns.size).toBe(1)

    // One welcome, one presence sync and one heartbeat: no handler left over from the first run.
    h.welcome()
    expect(sentOf('presence:sync')).toHaveLength(1)
    vi.advanceTimersByTime(4 * 60_000)
    expect(sentOf('heartbeat')).toHaveLength(1)
    usePeople.setState({ people: [] })
    expect(sentOf('presence:sync')).toHaveLength(2)
    expect(useConnection.getState().status).toBe('connected')
  })

  it('applies file availability and ignores errors about ended file transfers', () => {
    startSession()
    h.welcome()
    const id = '01J00000000000000000000001'
    useChat.setState({
      messages: [
        {
          id,
          authorId: 'aaaaaaaaaaaaaaaa',
          authorName: 'Ana',
          text: '',
          createdAt: 0,
          version: 1,
          file: { name: 'a.txt', size: 1, type: '', sha256: 'a'.repeat(64) },
          fileAvailable: true,
        },
      ],
    })
    const receive = (m: ServerMessage) => {
      for (const fn of h.messageFns) fn(m)
    }
    receive({ type: 'chat:file-status', id, available: false })
    expect(useChat.getState().messages[0]?.fileAvailable).toBe(false)

    vi.mocked(toast.error).mockClear()
    for (const requestType of [
      'file:request',
      'file:signal',
      'file:done',
      'file:cancel',
      'file:relay',
    ]) {
      receive({
        type: 'room:error',
        code: 'not_found',
        message: 'That transfer no longer exists.',
        requestType,
      })
    }
    expect(toast.error).not.toHaveBeenCalled()
    useChat.setState({ messages: [] })
  })

  it('after restoring a room, claims its held files only after the chat batches', () => {
    startSession()
    h.welcome()
    const receive = (m: ServerMessage) => {
      for (const fn of h.messageFns) fn(m)
    }
    const code = 'K7Q4MX'
    const me = 'abcdefghijklmnop'
    const id = '01J00000000000000000000002'
    const message: ChatMessage = {
      id,
      authorId: me,
      authorName: 'Ana',
      text: '',
      createdAt: 0,
      version: 1,
      file: { name: 'a.txt', size: 1, type: '', sha256: 'a'.repeat(64) },
      fileAvailable: true,
    }
    const joined = (messages: ChatMessage[]): ServerMessage => ({
      type: 'room:joined',
      sessionToken: 'A'.repeat(43),
      state: {
        code,
        createdAt: 1,
        hostMemberId: me,
        settings: structuredClone(DEFAULT_ROOM_SETTINGS),
        you: me,
        messages,
        tombstones: [],
        tabs: [],
        viewerRole: 'member',
        members: [
          {
            memberId: me,
            name: 'Ana',
            deviceLabel: 'Chrome on Windows',
            role: 'host',
            joinedAt: 1,
            online: true,
            lastSeen: 1,
          },
        ],
      },
    })
    useRoom.setState({ intent: { kind: 'join', code } })
    receive(joined([message]))
    holdFile(id, new File(['x'], 'a.txt'))
    h.sent.length = 0

    // The server restarted: this page brings the room back, then its history and its files.
    for (const fn of h.statusFns) fn('connected')
    for (const fn of h.messageFns) {
      fn({
        type: 'welcome',
        bootId: 'boot-2',
        uptimeSec: 1,
        restoreWindowSec: 60,
        publicId: '00000000-0000-4000-8000-000000000000',
      })
    }
    expect(sentOf('room:restore')).toHaveLength(1)
    receive(joined([]))

    const order = h.sent
      .map((m) => m.type)
      .filter((t) => t.startsWith('room:restore') || t === 'chat:file-claim')
    expect(order).toEqual(['room:restore', 'room:restore:chat', 'chat:file-claim'])
    expect(sentOf('chat:file-claim')).toEqual([{ type: 'chat:file-claim', ids: [id] }])

    releaseAllFiles()
    useChat.setState({ messages: [] })
  })

  it('a page hidden long enough stays stopped once the session is stopped', () => {
    startSession()
    h.welcome()
    fakeDocument.visibilityState = 'hidden'
    fakeDocument.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(10 * 60_000)
    expect(h.control.stops).toBe(1)

    stopSession()
    fakeDocument.visibilityState = 'visible'
    fakeDocument.dispatchEvent(new Event('visibilitychange'))
    expect(h.control.starts).toBe(1)

    // Started again: the hidden-page pause is forgotten.
    startSession()
    expect(h.control.starts).toBe(2)
  })
})
