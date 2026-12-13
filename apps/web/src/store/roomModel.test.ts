import { DEFAULT_ROOM_SETTINGS } from '@codeshare/shared'
import { describe, expect, it } from 'vitest'
import {
  applyHostChange,
  onlineCount,
  removeMember,
  upsertMember,
  type MemberInfo,
  type RoomInfo,
} from './roomModel'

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

  it('applies a host change from the viewer’s own copy', () => {
    const info: RoomInfo = {
      code: 'K7Q4MX',
      createdAt: 0,
      hostMemberId: m('a', 1).memberId,
      settings: DEFAULT_ROOM_SETTINGS,
      you: m('a', 1).memberId,
      viewerRole: 'host',
    }
    const next = applyHostChange(info, m('b', 2).memberId, {
      viewerRole: 'member',
      members: [m('a', 1), m('b', 2)],
    })
    expect(next).toMatchObject({ hostMemberId: m('b', 2).memberId, viewerRole: 'member' })
    expect(next.you).toBe(info.you)
  })

  it('removes members and counts those online', () => {
    const list = [m('a', 1), m('b', 2, false), m('c', 3)]
    expect(onlineCount(list)).toBe(2)
    expect(removeMember(list, m('b', 2).memberId).map((x) => x.name)).toEqual(['a', 'c'])
  })
})
