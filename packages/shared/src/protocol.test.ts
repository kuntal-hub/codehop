import { describe, expect, it } from 'vitest'
import { utf8ByteLength } from './text'
import {
  chatMessageSchema,
  chatTextSchema,
  clientMessageSchema,
  DEFAULT_ROOM_SETTINGS,
  isListed,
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

  it('rooms are listed unless switched off, also when the field is missing (older exports)', () => {
    const base = {
      maxParticipants: 10,
      joinMode: 'auto' as const,
      exportPolicy: { mode: 'all' as const, allowed: [] },
    }
    expect(roomSettingsSchema.parse(base).listed).toBeUndefined()
    expect(isListed(base)).toBe(true)
    expect(isListed({ ...base, listed: true })).toBe(true)
    expect(isListed({ ...base, listed: false })).toBe(false)
    expect(isListed(DEFAULT_ROOM_SETTINGS)).toBe(true)
    // A partial update without `listed` must not switch it back on.
    expect(roomSettingsSchema.partial().parse({ joinMode: 'ask' })).toEqual({ joinMode: 'ask' })
  })
})

describe('views', () => {
  it('member views reject an ip field', () => {
    expect(memberViewSchema.safeParse(member).success).toBe(true)
    expect(memberViewSchema.safeParse({ ...member, ip: '1.2.3.4' }).success).toBe(false)
  })

  it('member views may carry a UUID public id', () => {
    const publicId = '3f2a9c1e-7b4d-8e5f-a6b7-c8d9e0f1a2b3'
    expect(memberViewSchema.safeParse({ ...member, publicId }).success).toBe(true)
    expect(memberViewSchema.safeParse({ ...member, publicId: 'nope' }).success).toBe(false)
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
      messages: [],
      tombstones: [],
      tabs: [],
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
        joinRequests: [],
        blocked: { memberIds: [], ips: [] },
      }).success,
    ).toBe(true)
  })

  it('a member copy of a host change carries no IPs, requests or host secret', () => {
    const hostChange = (view: unknown) =>
      parseServerMessage(JSON.stringify({ type: 'host:changed', hostMemberId: memberId, view })).ok
    const secret = `3.${'a'.repeat(43)}`
    expect(hostChange({ viewerRole: 'member', members: [member] })).toBe(true)
    expect(hostChange({ viewerRole: 'member', members: [{ ...member, ip: '1.2.3.4' }] })).toBe(
      false,
    )
    expect(
      hostChange({
        viewerRole: 'host',
        members: [{ ...member, ip: '1.2.3.4' }],
        joinRequests: [],
        hostSecret: secret,
        blocked: { memberIds: [], ips: ['1.2.3.4'] },
      }),
    ).toBe(true)
  })

  it('accepts a restore snapshot, and only well-formed host secrets', () => {
    const snapshot = {
      createdAt: 1,
      settings: {
        maxParticipants: 10,
        joinMode: 'auto',
        exportPolicy: { mode: 'all', allowed: [] },
      },
      hostMemberId: memberId,
      members: [{ memberId, name: 'Ana', deviceLabel: 'Chrome', joinedAt: 1, lastSeen: 2 }],
      tabs: [],
    }
    const restore = (snap: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'room:restore', code: 'K7Q4MX', snapshot: snap }))
        .ok
    expect(restore(snapshot)).toBe(true)
    expect(restore({ ...snapshot, hostSecret: `0.${'b'.repeat(43)}` })).toBe(true)
    expect(restore({ ...snapshot, hostSecret: 'b'.repeat(43) })).toBe(false)
    // Members in a snapshot never carry IPs.
    expect(restore({ ...snapshot, members: [{ ...snapshot.members[0], ip: '1.2.3.4' }] })).toBe(
      false,
    )
  })

  it('parses a server error message', () => {
    const r = parseServerMessage(
      JSON.stringify({ type: 'room:error', code: 'not_found', message: 'Room not found' }),
    )
    expect(r.ok).toBe(true)
  })
})

describe('chat messages', () => {
  const id = '01JF8ZK3Q4M5N6P7R8S9T0VWXY'

  it('accepts send, edit, delete and typing', () => {
    for (const msg of [
      { type: 'chat:send', id, text: 'hello' },
      { type: 'chat:edit', id, text: '``ts\nconst x = 1\n``' },
      { type: 'chat:delete', id },
      { type: 'chat:typing' },
    ]) {
      expect(clientMessageSchema.safeParse(msg).success).toBe(true)
    }
  })

  it.each([
    { type: 'chat:send', id: 'not-a-ulid', text: 'hi' },
    { type: 'chat:send', id: id.toLowerCase(), text: 'hi' },
    { type: 'chat:send', id, text: '' },
    { type: 'chat:send', id, text: '   \n  ' },
    { type: 'chat:edit', id },
    { type: 'chat:delete' },
  ])('rejects %j', (msg) => {
    expect(clientMessageSchema.safeParse(msg).success).toBe(false)
  })

  it('limits text to 100 KB of UTF-8, not characters', () => {
    const ascii = 'a'.repeat(100 * 1024)
    expect(chatTextSchema.safeParse(ascii).success).toBe(true)
    expect(chatTextSchema.safeParse(ascii + 'a').success).toBe(false)
    // 3 bytes each in UTF-8: 40k chars = 120 KB.
    expect(chatTextSchema.safeParse('€'.repeat(40_000)).success).toBe(false)
    expect(utf8ByteLength('€')).toBe(3)
  })

  it('parses server chat events', () => {
    const message = {
      id,
      authorId: memberId,
      authorName: 'Ana',
      text: 'hi',
      createdAt: 1,
      version: 1,
    }
    expect(parseServerMessage(JSON.stringify({ type: 'chat:message', message })).ok).toBe(true)
    expect(
      parseServerMessage(
        JSON.stringify({ type: 'chat:edited', message: { ...message, version: 2, editedAt: 2 } }),
      ).ok,
    ).toBe(true)
    expect(parseServerMessage(JSON.stringify({ type: 'chat:deleted', id })).ok).toBe(true)
  })
})

describe('admin messages', () => {
  const ok = (msg: unknown) => clientMessageSchema.safeParse(msg).success

  it('accepts well-formed host actions', () => {
    expect(ok({ type: 'admin:remove', memberId, blockIp: true })).toBe(true)
    expect(ok({ type: 'admin:transfer-host', memberId })).toBe(true)
    expect(ok({ type: 'admin:approve', requestId: 'AbC-_0123456789x' })).toBe(true)
    expect(ok({ type: 'admin:update-settings', settings: { joinMode: 'ask' } })).toBe(true)
    expect(ok({ type: 'admin:delete-room' })).toBe(true)
    expect(ok({ type: 'room:join:cancel' })).toBe(true)
  })

  it('rejects malformed ones', () => {
    expect(ok({ type: 'admin:remove', memberId })).toBe(false)
    expect(ok({ type: 'admin:approve', requestId: 'short' })).toBe(false)
    expect(ok({ type: 'admin:update-settings', settings: { maxParticipants: 1 } })).toBe(false)
    expect(ok({ type: 'admin:update-settings', settings: { joinMode: 'never' } })).toBe(false)
  })
})

describe('file messages', () => {
  const ULID = '01HZX3Y5K7M9N2P4Q6R8S0T1V2'
  const ULID2 = '01HZX3Y5K7M9N2P4Q6R8S0T1V3'
  const fileMeta = { name: 'report.pdf', size: 10, type: 'application/pdf', sha256: 'a'.repeat(64) }
  const ok = (msg: unknown) => parseClientMessage(JSON.stringify(msg)).ok
  const okServer = (msg: unknown) => parseServerMessage(JSON.stringify(msg)).ok

  it('accepts well-formed client file messages', () => {
    expect(ok({ type: 'chat:send-file', id: ULID, file: fileMeta })).toBe(true)
    expect(ok({ type: 'chat:send-file', id: ULID, file: fileMeta, replyTo: ULID2 })).toBe(true)
    expect(ok({ type: 'chat:file-claim', ids: [ULID, ULID2] })).toBe(true)
    expect(ok({ type: 'file:request', messageId: ULID, transferId: ULID2 })).toBe(true)
    expect(
      ok({ type: 'file:signal', transferId: ULID, signal: { kind: 'end-of-candidates' } }),
    ).toBe(true)
    for (const reason of ['cancelled', 'failed', 'busy']) {
      expect(ok({ type: 'file:cancel', transferId: ULID, reason })).toBe(true)
    }
    expect(ok({ type: 'file:done', transferId: ULID })).toBe(true)
    expect(ok({ type: 'file:relay', transferId: ULID })).toBe(true)
  })

  it('rejects malformed client file messages', () => {
    expect(ok({ type: 'chat:send-file', id: ULID, file: { ...fileMeta, size: 0 } })).toBe(false)
    expect(ok({ type: 'chat:send-file', id: ULID })).toBe(false)
    expect(ok({ type: 'chat:file-claim', ids: Array(501).fill(ULID) })).toBe(false)
    expect(ok({ type: 'chat:file-claim', ids: ['nope'] })).toBe(false)
    expect(ok({ type: 'file:cancel', transferId: ULID, reason: 'gone' })).toBe(false)
    expect(ok({ type: 'file:request', messageId: 'x', transferId: ULID })).toBe(false)
  })

  it('refuses an SDP over 16 KB', () => {
    const msg = {
      type: 'file:signal',
      transferId: ULID,
      signal: { kind: 'offer', sdp: 'x'.repeat(16 * 1024 + 1) },
    }
    expect(ok(msg)).toBe(false)
  })

  it('accepts well-formed server file messages', () => {
    expect(okServer({ type: 'chat:file-status', id: ULID, available: true })).toBe(true)
    expect(okServer({ type: 'file:request', messageId: ULID, transferId: ULID2 })).toBe(true)
    expect(
      okServer({ type: 'file:signal', transferId: ULID, signal: { kind: 'answer', sdp: 'v=0' } }),
    ).toBe(true)
    expect(okServer({ type: 'file:cancel', transferId: ULID, reason: 'gone' })).toBe(true)
    expect(okServer({ type: 'file:done', transferId: ULID })).toBe(true)
    expect(okServer({ type: 'file:relay-ticket', transferId: ULID, ticket: 'A'.repeat(32) })).toBe(
      true,
    )
    expect(okServer({ type: 'file:relay-ticket', transferId: ULID, ticket: 'A'.repeat(31) })).toBe(
      false,
    )
  })

  it('chat messages may carry file metadata and availability', () => {
    const base = {
      id: ULID,
      authorId: memberId,
      authorName: 'Ana',
      text: '',
      createdAt: 1,
      version: 1,
    }
    const parsed = chatMessageSchema.parse({ ...base, file: fileMeta, fileAvailable: true })
    expect(parsed.file).toEqual(fileMeta)
    expect(parsed.fileAvailable).toBe(true)
    expect(chatMessageSchema.safeParse({ ...base, file: { ...fileMeta, size: 0 } }).success).toBe(
      false,
    )
  })
})
