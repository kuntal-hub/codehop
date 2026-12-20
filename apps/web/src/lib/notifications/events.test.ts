import type { ChatMessage } from '@codehop/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import { useRoom } from '@/store/room'
import { useUi } from '@/store/ui'
import { noteRoomJoined, onChatNotice } from './events'
import { SETTLING_MS } from './model'
import { notify } from './notify'

vi.mock('./notify', () => ({ notify: vi.fn(), dismissNotification: vi.fn() }))
vi.mock('./system', () => ({ pageActive: () => true }))

const notifyMock = vi.mocked(notify)

const msg = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  authorId: 'b',
  authorName: 'Ana',
  text: 'hello there',
  createdAt: 0,
  version: 1,
  ...extra,
})

beforeEach(() => {
  vi.useFakeTimers()
  notifyMock.mockClear()
  useRoom.setState({
    info: { you: 'a', code: 'ABCDEF' } as unknown as NonNullable<
      ReturnType<typeof useRoom.getState>['info']
    >,
  })
  useChat.setState({ messages: [] })
  useUi.setState({ chatShown: false })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('chat notifications', () => {
  it('stays quiet while restored history arrives right after joining', () => {
    noteRoomJoined()
    onChatNotice(msg('m1'), true)
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('notifies a new message once the room has settled', () => {
    noteRoomJoined()
    vi.advanceTimersByTime(SETTLING_MS)
    onChatNotice(msg('m1'), true)
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'chat', title: 'Ana', key: 'chat-ABCDEF' }),
    )
  })

  it('ignores messages that are not new', () => {
    noteRoomJoined()
    vi.advanceTimersByTime(SETTLING_MS)
    onChatNotice(msg('m1'), false)
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('says when someone replies to you', () => {
    noteRoomJoined()
    vi.advanceTimersByTime(SETTLING_MS)
    useChat.setState({ messages: [msg('mine', { authorId: 'a', text: 'question' })] })
    onChatNotice(msg('m2', { replyTo: 'mine' }), true)
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'reply', title: 'Ana replied to you' }),
    )
  })

  it('names a shared file', () => {
    noteRoomJoined()
    vi.advanceTimersByTime(SETTLING_MS)
    const file = { name: 'report.pdf', size: 10, type: 'application/pdf', sha256: 'a'.repeat(64) }
    onChatNotice(msg('m3', { text: '', file }), true)
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'file', title: 'Ana shared report.pdf' }),
    )
  })
})
