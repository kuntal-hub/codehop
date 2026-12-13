import { describe, expect, it } from 'vitest'
import { onlineCount, removeMember, upsertMember, type MemberInfo } from './roomModel'

const m = (id: string, joinedAt: number, online = true): MemberInfo => ({
  memberId: id.padEnd(16, '_'),
  name: id,
  deviceLabel: 'Chrome on Windows',
  role: 'member',
  joinedAt,
  online,
  lastSeen: joinedAt,
})

describe('room model', () => {
  it('inserts members in join order and replaces existing ones', () => {
    let list: MemberInfo[] = []
    list = upsertMember(list, m('b', 2))
    list = upsertMember(list, m('a', 1))
    expect(list.map((x) => x.name)).toEqual(['a', 'b'])
    list = upsertMember(list, { ...m('a', 1), name: 'renamed' })
    expect(list.map((x) => x.name)).toEqual(['renamed', 'b'])
  })

  it('removes members and counts those online', () => {
    const list = [m('a', 1), m('b', 2, false), m('c', 3)]
    expect(onlineCount(list)).toBe(2)
    expect(removeMember(list, m('b', 2).memberId).map((x) => x.name)).toEqual(['a', 'c'])
  })
})
