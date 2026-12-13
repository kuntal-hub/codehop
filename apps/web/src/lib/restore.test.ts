import { DEFAULT_ROOM_SETTINGS, type ChatMessage, type TabMeta } from '@codeshare/shared'
import { describe, expect, it } from 'vitest'
import { mergeRestored, type ChatEntry } from '@/store/chatModel'
import type { MemberInfo, RoomInfo } from '@/store/roomModel'
import { CHAT_BATCH_BYTES, buildSnapshot, chatBatches } from './restore'
import { formatElapsed } from './useWaking'

const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'

const msg = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  authorId: A,
  authorName: 'Ana',
  text: `text ${id}`,
  createdAt: 0,
  version: 1,
  ...extra,
})

const info = (viewerRole: RoomInfo['viewerRole']): RoomInfo => ({
  code: 'K7Q4MX',
  createdAt: 123,
  hostMemberId: A,
  settings: DEFAULT_ROOM_SETTINGS,
  you: viewerRole === 'host' ? A : B,
  viewerRole,
})

const member = (memberId: string, online: boolean, lastSeen: number): MemberInfo => ({
  memberId,
  name: memberId === A ? 'Ana' : 'Ben',
  deviceLabel: 'Chrome on Windows',
  role: memberId === A ? 'host' : 'member',
  joinedAt: 1,
  online,
  lastSeen,
  ip: '10.0.0.1',
})

const tab: TabMeta = {
  id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2',
  title: 'a.ts',
  language: 'typescript',
  ownerId: A,
  createdAt: 5,
}

describe('mergeRestored', () => {
  it('keeps the union of both histories in time order, then our pending messages', () => {
    const local: ChatEntry[] = [msg('01A'), msg('01C'), { ...msg('01E'), pending: true }]
    const merged = mergeRestored([msg('01B'), msg('01D')], [], local)
    expect(merged.map((m) => m.id)).toEqual(['01A', '01B', '01C', '01D', '01E'])
    expect(merged.at(-1)?.pending).toBe(true)
  })

  it('takes the higher version, and a deletion always wins', () => {
    const local: ChatEntry[] = [
      msg('01A', { text: 'mine v3', version: 3 }),
      msg('01B', { text: 'mine v1' }),
      msg('01C', { text: '', deleted: true, version: 2 }),
      msg('01D'),
    ]
    const server = [
      msg('01A', { text: 'server v2', version: 2 }),
      msg('01B', { text: 'server v2', version: 2 }),
      msg('01C', { text: 'server v5', version: 5 }),
    ]
    const merged = mergeRestored(server, ['01D'], local)
    const byId = new Map(merged.map((m) => [m.id, m]))
    expect(byId.get('01A')?.text).toBe('mine v3')
    expect(byId.get('01B')?.text).toBe('server v2')
    expect(byId.get('01C')?.deleted).toBe(true)
    expect(byId.get('01D')).toMatchObject({ deleted: true, text: '' })
  })
})

describe('buildSnapshot', () => {
  it("includes the host's secret and blocklist, with IPs left out of members", () => {
    const snap = buildSnapshot({
      info: info('host'),
      members: [member(A, true, 10), member(B, false, 50)],
      tabs: [tab],
      hostSecret: `0.${'x'.repeat(43)}`,
      blocked: { memberIds: [], ips: ['10.0.0.9'] },
      now: 1000,
    })
    expect(snap.hostSecret).toBe(`0.${'x'.repeat(43)}`)
    expect(snap.blocked?.ips).toEqual(['10.0.0.9'])
    expect(snap.tabs).toEqual([tab])
    expect(snap.members).toHaveLength(2)
    for (const m of snap.members) expect(m).not.toHaveProperty('ip')
    // Online members count as seen now.
    expect(snap.members.find((m) => m.memberId === A)?.lastSeen).toBe(1000)
    expect(snap.members.find((m) => m.memberId === B)?.lastSeen).toBe(50)
  })

  it('never sends a secret or blocklist from a non-host', () => {
    const snap = buildSnapshot({
      info: info('member'),
      members: [],
      tabs: [],
      hostSecret: `0.${'x'.repeat(43)}`,
      blocked: { memberIds: [], ips: [] },
      now: 0,
    })
    expect(snap).not.toHaveProperty('hostSecret')
    expect(snap).not.toHaveProperty('blocked')
  })
})

describe('chatBatches', () => {
  it('leaves out pending messages and puts tombstones on the last batch', () => {
    const batches = chatBatches([
      msg('01A'),
      msg('01B', { text: '', deleted: true, version: 2 }),
      { ...msg('01C'), pending: true },
    ])
    expect(batches).toHaveLength(1)
    expect(batches[0]?.messages.map((m) => m.id)).toEqual(['01A', '01B'])
    expect(batches[0]?.tombstones).toEqual(['01B'])
    expect(batches[0]?.messages[0]).not.toHaveProperty('pending')
  })

  it('splits large histories into frames under the size limit', () => {
    const big = 'é'.repeat(50_000) // 100 KB in UTF-8
    const entries = Array.from({ length: 12 }, (_, i) =>
      msg(`01${String(i).padStart(2, '0')}`, { text: big }),
    )
    const batches = chatBatches(entries)
    expect(batches.length).toBeGreaterThan(2)
    const encoder = new TextEncoder()
    for (const b of batches) {
      expect(encoder.encode(JSON.stringify(b.messages)).length).toBeLessThanOrEqual(
        CHAT_BATCH_BYTES + 1000,
      )
    }
    expect(batches.flatMap((b) => b.messages)).toHaveLength(12)
  })

  it('sends nothing for an empty history', () => {
    expect(chatBatches([])).toEqual([])
  })
})

describe('formatElapsed', () => {
  it('formats m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(9_999)).toBe('0:09')
    expect(formatElapsed(75_000)).toBe('1:15')
  })
})
