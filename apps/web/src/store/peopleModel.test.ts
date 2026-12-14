import { describe, expect, it } from 'vitest'
import {
  blockPerson,
  EMPTY_PEOPLE,
  lastTogetherLabel,
  meetingsInRoom,
  parsePeople,
  PEOPLE_LIMIT,
  PEOPLE_TTL_MS,
  prunePeople,
  recordMeetings,
  removePerson,
  renamePersonIn,
  serializePeople,
  TOUCH_INTERVAL_MS,
  unblockPerson,
  type Meeting,
} from './peopleModel'
import type { MemberInfo } from './roomModel'

const pid = (n: number) => `00000000-0000-8000-8000-${String(n).padStart(12, '0')}`
const meet = (n: number, relation: Meeting['relation'] = 'hostedMe', name = `P${String(n)}`) => ({
  publicId: pid(n),
  name,
  relation,
})

describe('recordMeetings', () => {
  it('adds new people, most recent first', () => {
    let d = recordMeetings(EMPTY_PEOPLE, [meet(1)], 1000)
    d = recordMeetings(d, [meet(2, 'joinedMine')], 2000)
    expect(d.people.map((p) => p.name)).toEqual(['P2', 'P1'])
    expect(d.people[0]).toMatchObject({ hostedMe: false, joinedMine: true, firstMet: 2000 })
    expect(d.people[1]).toMatchObject({ hostedMe: true, joinedMine: false })
  })

  it('returns the same object when nothing worth storing changed', () => {
    const d = recordMeetings(EMPTY_PEOPLE, [meet(1)], 1000)
    expect(recordMeetings(d, [meet(1)], 1000 + TOUCH_INTERVAL_MS - 1)).toBe(d)
    expect(recordMeetings(d, [], 5000)).toBe(d)
  })

  it('updates the name, the relation and (at most once a minute) lastTogether', () => {
    const d = recordMeetings(EMPTY_PEOPLE, [meet(1)], 1000)
    const renamed = recordMeetings(d, [meet(1, 'hostedMe', 'New')], 1001)
    expect(renamed.people[0]).toMatchObject({ name: 'New', lastTogether: 1000 })
    const both = recordMeetings(renamed, [meet(1, 'joinedMine', 'New')], 1002)
    expect(both.people[0]).toMatchObject({ hostedMe: true, joinedMine: true })
    const later = recordMeetings(both, [meet(1, 'joinedMine', 'New')], 1000 + TOUCH_INTERVAL_MS)
    expect(later.people[0]?.lastTogether).toBe(1000 + TOUCH_INTERVAL_MS)
    expect(later.people[0]?.firstMet).toBe(1000)
  })

  it('keeps at most PEOPLE_LIMIT, dropping the least recently met', () => {
    let d = EMPTY_PEOPLE
    for (let i = 0; i <= PEOPLE_LIMIT; i++) d = recordMeetings(d, [meet(i)], i)
    expect(d.people).toHaveLength(PEOPLE_LIMIT)
    expect(d.people.some((p) => p.publicId === pid(0))).toBe(false)
  })

  it('never records blocked people', () => {
    const d = blockPerson(EMPTY_PEOPLE, pid(1), 'P1', 5)
    expect(recordMeetings(d, [meet(1)], 10)).toBe(d)
  })
})

describe('forget, block, unblock, prune', () => {
  it('rename updates a known person only', () => {
    const d = recordMeetings(EMPTY_PEOPLE, [meet(1)], 1)
    expect(renamePersonIn(d, pid(1), 'P1')).toBe(d)
    expect(renamePersonIn(d, pid(9), 'X')).toBe(d)
    expect(renamePersonIn(d, pid(1), 'New').people[0]).toMatchObject({
      name: 'New',
      lastTogether: 1,
    })
  })

  it('forget removes one person', () => {
    const d = recordMeetings(EMPTY_PEOPLE, [meet(1), meet(2)], 1)
    expect(removePerson(d, pid(1)).people.map((p) => p.publicId)).toEqual([pid(2)])
    expect(removePerson(d, pid(9))).toBe(d)
  })

  it('block forgets and remembers the block; unblock lets them back in', () => {
    const d = blockPerson(recordMeetings(EMPTY_PEOPLE, [meet(1)], 1), pid(1), 'P1', 2)
    expect(d.people).toEqual([])
    expect(d.blocked).toEqual([{ publicId: pid(1), name: 'P1', blockedAt: 2 }])
    const u = unblockPerson(d, pid(1))
    expect(u.blocked).toEqual([])
    expect(recordMeetings(u, [meet(1)], 3).people).toHaveLength(1)
  })

  it('prune forgets people not met for 90 days', () => {
    const d = recordMeetings(recordMeetings(EMPTY_PEOPLE, [meet(1)], 0), [meet(2)], 10)
    expect(prunePeople(d, PEOPLE_TTL_MS)).toBe(d)
    expect(prunePeople(d, PEOPLE_TTL_MS + 1).people.map((p) => p.publicId)).toEqual([pid(2)])
  })
})

describe('storage format', () => {
  it('round-trips', () => {
    const d = blockPerson(recordMeetings(EMPTY_PEOPLE, [meet(1), meet(2)], 7), pid(3), 'X', 8)
    expect(parsePeople(serializePeople(d))).toEqual(d)
  })

  it('survives garbage and keeps the valid entries', () => {
    expect(parsePeople(null)).toEqual(EMPTY_PEOPLE)
    expect(parsePeople('{nope')).toEqual(EMPTY_PEOPLE)
    expect(parsePeople('42')).toEqual(EMPTY_PEOPLE)
    const good = recordMeetings(EMPTY_PEOPLE, [meet(1)], 1).people[0]
    const raw = JSON.stringify({
      people: [good, { publicId: 'not-a-uuid', name: 'x' }, good],
      blocked: 'nope',
    })
    expect(parsePeople(raw)).toEqual({ people: [good], blocked: [] })
  })
})

describe('meetingsInRoom', () => {
  const member = (id: string, role: 'host' | 'member', publicId?: string): MemberInfo => ({
    memberId: id.padEnd(16, '_'),
    name: id,
    deviceLabel: 'Chrome on Windows',
    role,
    joinedAt: 1,
    online: true,
    lastSeen: 1,
    ...(publicId !== undefined ? { publicId } : {}),
  })
  const members = [
    member('ana', 'host', pid(1)),
    member('ben', 'member', pid(2)),
    member('cara', 'member', pid(3)),
    member('dan', 'member'),
  ]

  it('as a member: only the host', () => {
    const you = 'ben'.padEnd(16, '_')
    expect(meetingsInRoom({ you, viewerRole: 'member' }, members, pid(2))).toEqual([
      { publicId: pid(1), name: 'ana', relation: 'hostedMe' },
    ])
  })

  it('as the host: every other member with a public id', () => {
    const you = 'ana'.padEnd(16, '_')
    expect(meetingsInRoom({ you, viewerRole: 'host' }, members, pid(1))).toEqual([
      { publicId: pid(2), name: 'ben', relation: 'joinedMine' },
      { publicId: pid(3), name: 'cara', relation: 'joinedMine' },
    ])
  })
})

describe('lastTogetherLabel', () => {
  const now = new Date(2026, 11, 14, 15, 0).getTime()
  it('says today, yesterday, days and months', () => {
    expect(lastTogetherLabel(new Date(2026, 11, 14, 0, 5).getTime(), now, 'en')).toBe('today')
    expect(lastTogetherLabel(new Date(2026, 11, 13, 23, 0).getTime(), now, 'en')).toBe('yesterday')
    expect(lastTogetherLabel(new Date(2026, 11, 9, 12, 0).getTime(), now, 'en')).toBe('5 days ago')
    expect(lastTogetherLabel(new Date(2026, 9, 1).getTime(), now, 'en')).toBe('2 months ago')
  })
})
