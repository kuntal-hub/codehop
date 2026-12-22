import type { ClientMessage, RoomView } from '@codehop/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import type { ChatEntry } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import type { RoomInfo } from '@/store/roomModel'
import { noteDelivered, noteRead, onReceipt, receiptsJoined, resetReceipts } from './receipts'

const h = vi.hoisted(() => ({ sent: [] as ClientMessage[], online: true }))
vi.mock('../connection', () => ({
  control: {
    send: (m: ClientMessage) => {
      if (h.online) h.sent.push(m)
      return h.online
    },
  },
}))

const message = (authorId: string, createdAt: number): ChatEntry =>
  ({ id: `${authorId}${String(createdAt)}`, authorId, text: 'x', createdAt }) as ChatEntry
const messages = (...m: ChatEntry[]) => {
  useChat.setState({ messages: m })
}
const view = (receipts?: RoomView['receipts']) => ({ you: 'me', receipts }) as RoomView

beforeEach(() => {
  vi.useFakeTimers()
  h.sent.length = 0
  h.online = true
  useRoom.setState({ info: { you: 'me' } as RoomInfo })
})
afterEach(() => {
  resetReceipts()
  useChat.setState({ messages: [], receipts: {} })
  useRoom.setState({ info: null })
  vi.useRealTimers()
})

describe('receipts', () => {
  it('says once what was received and read, not for your own messages', () => {
    messages(message('ben', 100), message('me', 200))
    receiptsJoined(view([]), false)
    noteRead()
    vi.advanceTimersByTime(5000)
    expect(h.sent).toEqual([{ type: 'chat:receipt', delivered: 100, read: 100 }])
    noteRead()
    vi.advanceTimersByTime(5000)
    expect(h.sent).toHaveLength(1)
  })

  it('sends at most one a second, with the newest state', () => {
    receiptsJoined(view([]), false)
    for (let i = 1; i <= 20; i++) {
      messages(message('ben', i))
      noteDelivered()
      vi.advanceTimersByTime(100)
    }
    vi.advanceTimersByTime(1000)
    expect(h.sent.length).toBeLessThanOrEqual(4)
    expect(h.sent.at(-1)).toEqual({ type: 'chat:receipt', delivered: 20, read: 0 })
  })

  it('stays quiet with a server that doesn’t know receipts', () => {
    messages(message('ben', 100))
    receiptsJoined(view(undefined), false)
    noteRead()
    vi.advanceTimersByTime(5000)
    expect(h.sent).toEqual([])
  })

  it('what was read while offline is sent after reconnecting', () => {
    receiptsJoined(view([]), false)
    messages(message('ben', 100))
    h.online = false
    noteRead()
    vi.advanceTimersByTime(5000)
    h.online = true
    receiptsJoined(view([]), true)
    vi.advanceTimersByTime(5000)
    expect(h.sent).toEqual([{ type: 'chat:receipt', delivered: 100, read: 100 }])
  })

  it('keeps what others report', () => {
    onReceipt({ memberId: 'ben', delivered: 5, read: 2 })
    onReceipt({ memberId: 'ben', delivered: 4, read: 4 })
    expect(useChat.getState().receipts).toEqual({ ben: { delivered: 5, read: 4 } })
  })
})
