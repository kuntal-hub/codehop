import { describe, expect, it } from 'vitest'
import { mergeReceipts, messageStatus, statusDetail } from './receiptsModel'

const member = (memberId: string, over: { online?: boolean; joinedAt?: number } = {}) => ({
  memberId,
  name: memberId.toUpperCase(),
  online: true,
  joinedAt: 0,
  ...over,
})
const message = { authorId: 'me', createdAt: 100 }
const me = member('me')

describe('messageStatus', () => {
  it('goes from pending to sent, delivered and read', () => {
    const members = [me, member('ben')]
    expect(messageStatus({ ...message, pending: true }, members, {})).toBe('pending')
    expect(messageStatus(message, members, {})).toBe('sent')
    expect(messageStatus(message, members, { ben: { delivered: 99, read: 99 } })).toBe('sent')
    expect(messageStatus(message, members, { ben: { delivered: 100, read: 99 } })).toBe('delivered')
    expect(messageStatus(message, members, { ben: { delivered: 100, read: 100 } })).toBe('read')
  })

  it('waits for everyone who was here, not for the first', () => {
    const members = [me, member('ben'), member('cat')]
    const ben = { delivered: 100, read: 100 }
    expect(messageStatus(message, members, { ben })).toBe('sent')
    expect(messageStatus(message, members, { ben, cat: { delivered: 100, read: 0 } })).toBe(
      'delivered',
    )
  })

  it('is only sent while the other person is offline', () => {
    expect(messageStatus(message, [me, member('ben', { online: false })], {})).toBe('sent')
  })

  it('someone offline who never got it holds nothing up, but one who got it still counts', () => {
    const members = [me, member('ben'), member('cat', { online: false })]
    const ben = { delivered: 100, read: 100 }
    expect(messageStatus(message, members, { ben })).toBe('read')
    expect(messageStatus(message, members, { ben, cat: { delivered: 100, read: 0 } })).toBe(
      'delivered',
    )
  })

  it('someone who joined later changes nothing', () => {
    const members = [me, member('ben'), member('dan', { joinedAt: 200 })]
    expect(messageStatus(message, members, { ben: { delivered: 100, read: 100 } })).toBe('read')
  })

  it('stays read after the reader left, and counts later readers when nobody was here', () => {
    const read = { delivered: 300, read: 300 }
    const dan = member('dan', { joinedAt: 200 })
    expect(messageStatus(message, [me], { ben: read })).toBe('read')
    expect(messageStatus(message, [me, dan], { dan: read })).toBe('read')
  })

  it('your own other tabs are not readers', () => {
    expect(messageStatus(message, [me], { me: { delivered: 300, read: 300 } })).toBe('sent')
  })
})

it('statusDetail names people', () => {
  const members = [me, member('ben'), member('cat'), member('dan')]
  const receipts = { ben: { delivered: 100, read: 100 }, cat: { delivered: 100, read: 0 } }
  expect(statusDetail(message, members, receipts)).toBe('Read by BEN. Delivered to CAT.')
  expect(statusDetail(message, members, {})).toBe('Sent')
})

it('mergeReceipts never goes back', () => {
  const merged = mergeReceipts({ ben: { delivered: 5, read: 3 } }, [
    { memberId: 'ben', delivered: 4, read: 4 },
    { memberId: 'cat', delivered: 1, read: 0 },
  ])
  expect(merged).toEqual({ ben: { delivered: 5, read: 4 }, cat: { delivered: 1, read: 0 } })
})
