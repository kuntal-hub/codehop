import { describe, expect, it } from 'vitest'
import {
  clientMessageSchema,
  memberViewSchema,
  parseClientMessage,
  parseServerMessage,
  roomSettingsSchema,
  roomViewSchema,
} from './protocol'

const clientId = '3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b'
const memberId = 'abcdefghijklmnop'
const token = 'A'.repeat(43)

const member = {
  memberId,
  name: 'Ana',
  deviceLabel: 'Chrome on Android',
  role: 'host' as const,
  joinedAt: 1,
  online: true,
  lastSeen: 1,
}

describe('client messages', () => {
  it('accepts a valid hello and trims the name', () => {
    const r = clientMessageSchema.parse({ type: 'hello', clientId, name: '  Ana  ' })
    expect(r).toEqual({ type: 'hello', clientId, name: 'Ana' })
  })

  it.each([
    { type: 'hello', clientId: 'not-a-uuid', name: 'Ana' },
    { type: 'hello', clientId, name: '' },
    { type: 'hello', clientId, name: '   ' },
    { type: 'hello', clientId, name: 'x'.repeat(41) },
    { type: 'hello', clientId, name: 'bad\u0000name' },
    { type: 'room:join', code: 'k7q4mx' },
    { type: 'room:join', code: 'K7Q-4MX' },
    { type: 'room:join', code: 'K7Q4MX', sessionToken: 'short' },
    { type: 'room:create', settings: { maxParticipants: 1 } },
    { type: 'room:create', settings: { maxParticipants: 21 } },
    { type: 'room:create', settings: { maxParticipants: 5.5 } },
    { type: 'room:create', settings: { joinMode: 'open' } },
    { type: 'nope' },
    {},
    null,
    'hello',
  ])('rejects %j', (msg) => {
    expect(clientMessageSchema.safeParse(msg).success).toBe(false)
  })

  it('accepts room:create with partial or no settings', () => {
    expect(clientMessageSchema.safeParse({ type: 'room:create' }).success).toBe(true)
    expect(
      clientMessageSchema.safeParse({ type: 'room:create', settings: { joinMode: 'ask' } }).success,
    ).toBe(true)
  })

  it('accepts room:join with and without a session token', () => {
    expect(clientMessageSchema.safeParse({ type: 'room:join', code: 'K7Q4MX' }).success).toBe(true)
    expect(
      clientMessageSchema.safeParse({ type: 'room:join', code: 'K7Q4MX', sessionToken: token })
        .success,
    ).toBe(true)
  })

  it('parseClientMessage handles malformed JSON', () => {
    expect(parseClientMessage('{nope').ok).toBe(false)
    expect(parseClientMessage('{"type":"heartbeat"}')).toEqual({
      ok: true,
      value: { type: 'heartbeat' },
    })
  })
})

describe('settings', () => {
  it('bounds maxParticipants to 2–20', () => {
    const base = { joinMode: 'auto', exportPolicy: { mode: 'all', allowed: [] } }
    expect(roomSettingsSchema.safeParse({ ...base, maxParticipants: 2 }).success).toBe(true)
    expect(roomSettingsSchema.safeParse({ ...base, maxParticipants: 20 }).success).toBe(true)
    expect(roomSettingsSchema.safeParse({ ...base, maxParticipants: 1 }).success).toBe(false)
    expect(roomSettingsSchema.safeParse({ ...base, maxParticipants: 21 }).success).toBe(false)
  })
})

describe('views', () => {
  it('member views reject an ip field', () => {
    expect(memberViewSchema.safeParse(member).success).toBe(true)
    expect(memberViewSchema.safeParse({ ...member, ip: '1.2.3.4' }).success).toBe(false)
  })

  it('a member-role room view cannot carry IPs', () => {
    const base = {
      code: 'K7Q4MX',
      createdAt: 1,
      hostMemberId: memberId,
      settings: {
        maxParticipants: 10,
        joinMode: 'auto',
        exportPolicy: { mode: 'all', allowed: [] },
      },
      you: memberId,
    }
    expect(
      roomViewSchema.safeParse({ ...base, viewerRole: 'member', members: [member] }).success,
    ).toBe(true)
    expect(
      roomViewSchema.safeParse({
        ...base,
        viewerRole: 'member',
        members: [{ ...member, ip: '1.2.3.4' }],
      }).success,
    ).toBe(false)
    expect(
      roomViewSchema.safeParse({
        ...base,
        viewerRole: 'host',
        members: [{ ...member, ip: '1.2.3.4' }],
      }).success,
    ).toBe(true)
  })

  it('parses a server error message', () => {
    const r = parseServerMessage(
      JSON.stringify({ type: 'room:error', code: 'not_found', message: 'Room not found' }),
    )
    expect(r.ok).toBe(true)
  })
})
