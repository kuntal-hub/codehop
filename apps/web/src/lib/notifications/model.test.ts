import type { ChatMessage } from '@codehop/shared'
import { describe, expect, it } from 'vitest'
import {
  addEntry,
  chatNotice,
  delivery,
  markAllRead,
  MAX_ENTRIES,
  unreadCount,
  type NotificationEntry,
} from './model'

const entry = (id: string, extra: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id,
  kind: 'chat',
  title: id,
  at: 0,
  read: false,
  ...extra,
})

describe('notification list', () => {
  it('addEntry puts the newest first and caps at 50', () => {
    let list: NotificationEntry[] = []
    for (let i = 0; i <= MAX_ENTRIES; i++) list = addEntry(list, entry(`e${String(i)}`))
    expect(MAX_ENTRIES).toBe(50)
    expect(list).toHaveLength(50)
    expect(list[0]?.id).toBe('e50')
    expect(list.some((e) => e.id === 'e0')).toBe(false)
  })

  it('addEntry replaces an entry with the same key and moves it to the top', () => {
    const a = entry('a', { key: 'chat-ROOM', read: true, title: 'Ana', body: 'hi' })
    const b = entry('b')
    const c = entry('c', { key: 'chat-ROOM', read: false, title: 'Ben', body: 'hello' })
    const list = addEntry([b, a], c)
    expect(list.map((e) => e.id)).toEqual(['c', 'b'])
    expect(list[0]?.title).toBe('Ben')
    // Something new: unread again, even though the old entry had been seen.
    expect(list[0]?.read).toBe(false)
  })

  it('addEntry keeps the read state when the same notification is sent again unchanged', () => {
    // A join request re-sent when the host changes is not news.
    const a = entry('a', { key: 'join-1', read: true, title: 'Ana wants to join', body: 'x' })
    const again = entry('c', { key: 'join-1', read: false, title: 'Ana wants to join', body: 'x' })
    expect(addEntry([a], again)[0]?.read).toBe(true)
  })

  it('counts unread entries and marks all read', () => {
    const list = [entry('a'), entry('b', { read: true }), entry('c')]
    expect(unreadCount(list)).toBe(2)
    expect(unreadCount(markAllRead(list))).toBe(0)
  })
})

describe('delivery', () => {
  const base = {
    pageActive: true,
    dnd: false,
    urgent: false,
    inApp: true,
    wantsSystem: true,
    systemAllowed: true,
  }

  it('toasts only while the page is active', () => {
    expect(delivery(base)).toEqual({ toast: true, system: false })
  })

  it('also shows a system notification when the page is in the background', () => {
    expect(delivery({ ...base, pageActive: false })).toEqual({ toast: true, system: true })
  })

  it('shows no system notification without permission', () => {
    expect(delivery({ ...base, pageActive: false, systemAllowed: false })).toEqual({
      toast: true,
      system: false,
    })
  })

  it('stays silent during do not disturb', () => {
    expect(delivery({ ...base, dnd: true })).toEqual({ toast: false, system: false })
    expect(delivery({ ...base, dnd: true, pageActive: false })).toEqual({
      toast: false,
      system: false,
    })
  })

  it('still toasts urgent notifications during do not disturb, without a system one', () => {
    expect(delivery({ ...base, dnd: true, urgent: true, pageActive: false })).toEqual({
      toast: true,
      system: false,
    })
  })

  it('skips the toast for notifications that are not shown in the app', () => {
    expect(delivery({ ...base, inApp: false })).toEqual({ toast: false, system: false })
    expect(delivery({ ...base, inApp: false, pageActive: false })).toEqual({
      toast: false,
      system: true,
    })
  })
})

describe('chatNotice', () => {
  const message: ChatMessage = {
    id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2',
    authorId: 'b',
    authorName: 'Ana',
    text: 'hi',
    createdAt: 0,
    version: 1,
  }
  const base = {
    message,
    you: 'a',
    repliedToMine: false,
    pref: 'all' as const,
    chatOnScreen: false,
    pageActive: true,
    settling: false,
  }
  const file: NonNullable<ChatMessage['file']> = {
    name: 'report.pdf',
    size: 10,
    type: 'application/pdf',
    sha256: 'a'.repeat(64),
  }

  it('notifies a message from someone else while chat is hidden', () => {
    expect(chatNotice(base)).toBe('chat')
  })

  it('ignores own, system and deleted messages, the settling window and pref off', () => {
    expect(chatNotice({ ...base, message: { ...message, authorId: 'a' } })).toBeNull()
    expect(chatNotice({ ...base, message: { ...message, system: true } })).toBeNull()
    expect(chatNotice({ ...base, message: { ...message, deleted: true } })).toBeNull()
    expect(chatNotice({ ...base, settling: true })).toBeNull()
    expect(chatNotice({ ...base, pref: 'off' })).toBeNull()
  })

  it('is quiet while chat is on screen and the page is active, not when the page is away', () => {
    expect(chatNotice({ ...base, chatOnScreen: true })).toBeNull()
    expect(chatNotice({ ...base, chatOnScreen: true, pageActive: false })).toBe('chat')
  })

  it('marks replies to your messages, which the replies pref keeps', () => {
    expect(chatNotice({ ...base, repliedToMine: true })).toBe('reply')
    expect(chatNotice({ ...base, repliedToMine: true, pref: 'replies' })).toBe('reply')
    expect(chatNotice({ ...base, pref: 'replies' })).toBeNull()
  })

  it('marks shared files, which the replies pref drops', () => {
    expect(chatNotice({ ...base, message: { ...message, text: '', file } })).toBe('file')
    expect(
      chatNotice({ ...base, pref: 'replies', message: { ...message, text: '', file } }),
    ).toBeNull()
  })
})
