import type { ChatMessage } from '@codehop/shared'
import { describe, expect, it } from 'vitest'
import {
  applyDeleted,
  applyEdited,
  applyFileStatus,
  applyIncoming,
  mergeJoined,
  startsGroup,
  type ChatEntry,
} from './chatModel'

const msg = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  authorId: 'aaaaaaaaaaaaaaaa',
  authorName: 'Ana',
  text: id,
  createdAt: 0,
  version: 1,
  ...extra,
})
const pending = (id: string): ChatEntry => ({ ...msg(id), pending: true })
const ids = (l: ChatEntry[]) => l.map((m) => `${m.id}${m.pending ? '⏳' : ''}`)

describe('chat model', () => {
  it('appends new messages before pending ones', () => {
    const list = applyIncoming([msg('a'), pending('p')], msg('b'))
    expect(ids(list)).toEqual(['a', 'b', 'p⏳'])
  })

  it('confirms a pending message in place of the pending copy', () => {
    const list = applyIncoming([msg('a'), pending('p1'), pending('p2')], msg('p1'))
    expect(ids(list)).toEqual(['a', 'p1', 'p2⏳'])
  })

  it('ignores stale duplicates', () => {
    const v2 = msg('a', { version: 2, text: 'new' })
    expect(applyIncoming([v2], msg('a'))[0]?.text).toBe('new')
  })

  it('applies edits only with a newer or equal version', () => {
    const list = [msg('a', { version: 3, text: 'v3' })]
    expect(applyEdited(list, msg('a', { version: 2, text: 'v2' }))[0]?.text).toBe('v3')
    expect(applyEdited(list, msg('a', { version: 4, text: 'v4' }))[0]?.text).toBe('v4')
  })

  it('turns deleted messages into placeholders', () => {
    const [m] = applyDeleted([msg('a')], 'a')
    expect(m).toMatchObject({ id: 'a', text: '', deleted: true })
    expect(m && 'pending' in m).toBe(false)
  })

  it('marks a file message available or not, leaving other messages alone', () => {
    const file = { name: 'a.txt', size: 1, type: '', sha256: 'a'.repeat(64) }
    const list = [msg('a'), msg('f', { text: '', file, fileAvailable: true })]
    const off = applyFileStatus(list, 'f', false)
    expect(off[1]?.fileAvailable).toBe(false)
    expect(off[0]).toBe(list[0])
    expect(applyFileStatus(off, 'f', true)[1]?.fileAvailable).toBe(true)
    // Not a file message, or not in the list: nothing changes.
    expect(applyFileStatus(list, 'a', false)).toBe(list)
    expect(applyFileStatus(list, 'zzz', false)).toBe(list)
  })

  it('drops the file of a deleted file message', () => {
    const file = { name: 'a.txt', size: 1, type: '', sha256: '0'.repeat(64) }
    const list: ChatEntry[] = [{ ...msg('f', { text: '', file, fileAvailable: true }) }]
    const [deleted] = applyDeleted(list, 'f')
    expect(deleted).toMatchObject({ id: 'f', deleted: true })
    expect(deleted).not.toHaveProperty('file')
    expect(deleted).not.toHaveProperty('fileAvailable')
  })

  it('keeps unconfirmed local messages when rejoining', () => {
    const local = [msg('a'), pending('p1'), pending('p2'), pending('gone')]
    const merged = mergeJoined([msg('a'), msg('p1')], ['gone'], local)
    expect(ids(merged)).toEqual(['a', 'p1', 'p2⏳'])
  })

  it('groups consecutive messages by author within 5 minutes', () => {
    const a = msg('a', { createdAt: 0 })
    expect(startsGroup(undefined, a)).toBe(true)
    expect(startsGroup(a, msg('b', { createdAt: 60_000 }))).toBe(false)
    expect(startsGroup(a, msg('b', { createdAt: 6 * 60_000 }))).toBe(true)
    expect(startsGroup(a, msg('b', { authorId: 'bbbbbbbbbbbbbbbb' }))).toBe(true)
  })

  it('never groups a system announcement with the messages around it', () => {
    const a = msg('a')
    const sys = msg('s', { system: true })
    expect(startsGroup(a, sys)).toBe(true)
    expect(startsGroup(sys, msg('b'))).toBe(true)
  })
})
