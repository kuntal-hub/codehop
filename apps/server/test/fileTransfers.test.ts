import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILE_LIMITS, LIMITS, type ChatFile, type ServerMessage } from '@codehop/shared'
import { ContentBudget } from '../src/budget'
import { deriveMemberId } from '../src/crypto'
import type { Logger } from '../src/log'
import { ChatService } from '../src/rooms/chat'
import { FileTransferService } from '../src/rooms/fileTransfers'
import { RoomManager } from '../src/rooms/RoomManager'
import type { Connection } from '../src/rooms/types'

type FakeConn = Connection & { sent: ServerMessage[] }

let connSeq = 0
let idSeq = 0

/** A unique, ULID-shaped id. */
function uid(): string {
  return `01JF8ZK3Q4M5N6P7R8${String(++idSeq).padStart(8, '0')}`
}

function fakeConn(name: string, clientId: string = randomUUID(), ip = '127.0.0.1'): FakeConn {
  const sent: ServerMessage[] = []
  return {
    id: ++connSeq,
    ip,
    deviceLabel: 'Test',
    clientId,
    publicId: undefined,
    name,
    roomCode: undefined,
    pendingRequest: undefined,
    sent,
    send: (msg) => {
      sent.push(msg)
    },
    close: () => undefined,
  }
}

const SHA = 'a'.repeat(64)
const file = (size = 1234): ChatFile => ({
  name: 'notes.txt',
  size,
  type: 'text/plain',
  sha256: SHA,
})

/** The frames of one type a connection has received. */
function frames<T extends ServerMessage['type']>(
  conn: FakeConn,
  type: T,
): Extract<ServerMessage, { type: T }>[] {
  return conn.sent.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type)
}

const cancels = (conn: FakeConn) =>
  frames(conn, 'file:cancel').map((m) => ({ id: m.transferId, reason: m.reason }))

function setup() {
  const logger: Logger = { event: () => undefined }
  const rooms = new RoomManager({
    maxRooms: 10,
    roomIdleTtlMs: 600_000,
    hostSecretKey: 'test-host-secret-key-0123456789abcdef',
    restoreWindowMs: 0,
    uptimeMs: () => 0,
    logger,
  })
  const chat = new ChatService(rooms, new ContentBudget(10_000_000), logger)
  const transfers = new FileTransferService(rooms, chat, logger)

  const ana = fakeConn('Ana')
  rooms.create(ana, undefined)
  const code = ana.roomCode ?? ''
  const join = (name: string, clientId?: string, ip?: string): FakeConn => {
    const c = fakeConn(name, clientId, ip)
    rooms.join(c, code, undefined)
    return c
  }
  /** `holder` shares a file; returns its message id. */
  const share = (holder: FakeConn, size = 1234): string => {
    const id = uid()
    chat.sendFile(holder, id, file(size))
    return id
  }
  return { rooms, chat, transfers, ana, code, join, share }
}

let current: ReturnType<typeof setup> | undefined

function fresh() {
  current = setup()
  return current
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  current?.transfers.dispose()
  current?.rooms.dispose()
  current = undefined
  vi.useRealTimers()
})

describe('FileTransferService', () => {
  it('request reaches the connection that shared the file, not another tab of the same member', () => {
    const { transfers, join, share } = fresh()
    const benId = randomUUID()
    const benA = join('Ben', benId)
    const benB = join('Ben', benId)
    const cat = join('Cat')
    const messageId = share(benA)
    const transferId = uid()

    expect(transfers.request(cat, messageId, transferId)).toEqual({ ok: true })

    expect(frames(benA, 'file:request')).toEqual([{ type: 'file:request', messageId, transferId }])
    expect(frames(benB, 'file:request')).toEqual([])
    expect(frames(cat, 'file:request')).toEqual([])
  })

  it('signal is forwarded to the other side only', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const transferId = uid()
    expect(transfers.request(cat, share(ben), transferId)).toEqual({ ok: true })

    const offer = { kind: 'offer', sdp: 'v=0' } as const
    const answer = { kind: 'answer', sdp: 'v=0 answer' } as const
    expect(transfers.signal(ben, transferId, offer)).toEqual({ ok: true })
    expect(transfers.signal(cat, transferId, answer)).toEqual({ ok: true })

    expect(frames(cat, 'file:signal')).toEqual([{ type: 'file:signal', transferId, signal: offer }])
    expect(frames(ben, 'file:signal')).toEqual([
      { type: 'file:signal', transferId, signal: answer },
    ])

    expect(transfers.signal(dan, transferId, offer)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(frames(dan, 'file:signal')).toEqual([])
    expect(frames(ben, 'file:signal')).toHaveLength(1)
    expect(frames(cat, 'file:signal')).toHaveLength(1)
  })

  it('signal for an unknown transfer is not_found', () => {
    const { transfers, join } = fresh()
    const ben = join('Ben')
    expect(transfers.signal(ben, uid(), { kind: 'end-of-candidates' })).toMatchObject({
      ok: false,
      code: 'not_found',
    })
  })

  it('request is refused for an unavailable, deleted, or text message', () => {
    const { rooms, chat, transfers, ana, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')

    const text = uid()
    chat.send(ben, text, 'just text')
    const deleted = share(ben)
    chat.delete(ben, deleted)
    const away = join('Away')
    const unavailable = share(away)
    // Away's connection goes away: its file stops being available.
    rooms.disconnect(away)

    for (const messageId of [text, deleted, unavailable, uid()]) {
      expect(transfers.request(cat, messageId, uid())).toMatchObject({
        ok: false,
        code: 'not_found',
      })
    }
    expect(frames(ben, 'file:request')).toEqual([])
    expect(frames(ana, 'file:request')).toEqual([])
  })

  it('request needs a room', () => {
    const { transfers, join, share } = fresh()
    const messageId = share(join('Ben'))
    expect(transfers.request(fakeConn('Loner'), messageId, uid())).toMatchObject({
      ok: false,
      code: 'not_in_room',
    })
  })

  it('a connection cannot request its own file', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    expect(transfers.request(ben, share(ben), uid())).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
  })

  it('a requester can have at most 3 transfers', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const messageId = share(ben)
    for (let i = 0; i < FILE_LIMITS.maxDownloadsPerRequester; i++) {
      expect(transfers.request(cat, messageId, uid())).toEqual({ ok: true })
    }
    expect(transfers.request(cat, messageId, uid())).toMatchObject({
      ok: false,
      code: 'limit_reached',
    })
    expect(frames(ben, 'file:request')).toHaveLength(FILE_LIMITS.maxDownloadsPerRequester)

    // Someone else is unaffected, and a finished transfer frees a slot.
    expect(transfers.request(join('Dan'), messageId, uid())).toEqual({ ok: true })
    const first = frames(ben, 'file:request')[0]?.transferId ?? ''
    transfers.done(cat, first)
    expect(transfers.request(cat, messageId, uid())).toEqual({ ok: true })
  })

  it('a transferId cannot be reused or hijacked', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const messageId = share(ben)
    const transferId = uid()
    expect(transfers.request(cat, messageId, transferId)).toEqual({ ok: true })

    expect(transfers.request(cat, messageId, transferId)).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(transfers.request(dan, messageId, transferId)).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(frames(ben, 'file:request')).toHaveLength(1)
  })

  it('the requester leaving mid-transfer cancels it and tells the holder', () => {
    const { rooms, transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)

    rooms.leave(cat)

    expect(cancels(ben)).toEqual([{ id: transferId, reason: 'gone' }])
    // The transfer is gone: nobody can signal on it, and Ben's upload slot is free.
    expect(transfers.signal(ben, transferId, { kind: 'end-of-candidates' })).toMatchObject({
      ok: false,
      code: 'not_found',
    })
  })

  it('the requester disconnecting cancels it too', () => {
    const { rooms, transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    rooms.disconnect(cat)
    expect(cancels(ben)).toEqual([{ id: transferId, reason: 'gone' }])
  })

  it('the holder disconnecting cancels the transfer and tells the requester', () => {
    const { rooms, transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    rooms.disconnect(ben)
    expect(cancels(cat)).toEqual([{ id: transferId, reason: 'gone' }])
  })

  it('the file becoming unavailable cancels its transfers', () => {
    const { chat, transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const messageId = share(ben)
    const other = share(ben)
    const t1 = uid()
    const t2 = uid()
    const t3 = uid()
    transfers.request(cat, messageId, t1)
    transfers.request(dan, messageId, t2)
    transfers.request(dan, other, t3)

    chat.delete(ben, messageId)

    expect(cancels(cat)).toEqual([{ id: t1, reason: 'gone' }])
    expect(cancels(dan)).toEqual([{ id: t2, reason: 'gone' }])
    expect(
      cancels(ben)
        .map((c) => c.id)
        .sort(),
    ).toEqual([t1, t2].sort())
    // The other file's transfer is untouched.
    expect(transfers.signal(dan, t3, { kind: 'end-of-candidates' })).toEqual({ ok: true })
  })

  it('a file trimmed out of the 500-message window cancels its transfers', () => {
    const { chat, transfers, ana, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)

    for (let i = 0; i < LIMITS.maxMessages; i++) chat.send(ana, uid(), `m${String(i)}`)

    expect(cancels(cat)).toEqual([{ id: transferId, reason: 'gone' }])
    expect(cancels(ben)).toEqual([{ id: transferId, reason: 'gone' }])
  })

  it('removing a member cancels their transfers', () => {
    const { rooms, transfers, ana, code, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const asHolder = uid()
    const asRequester = uid()
    transfers.request(cat, share(ben), asHolder)
    transfers.request(ben, share(dan), asRequester)
    const benMemberId = deriveMemberId(code, ben.clientId ?? '')

    expect(rooms.remove(ana, benMemberId, false)).toEqual({ ok: true })

    expect(cancels(cat)).toEqual([{ id: asHolder, reason: 'gone' }])
    expect(cancels(dan)).toEqual([{ id: asRequester, reason: 'gone' }])
  })

  it('deleting the room cancels its transfers', () => {
    const { rooms, transfers, ana, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    expect(rooms.deleteRoom(ana)).toEqual({ ok: true })
    expect(transfers.signal(cat, transferId, { kind: 'end-of-candidates' })).toMatchObject({
      ok: false,
      code: 'not_found',
    })
  })

  it('a transfer with no setup traffic for 2 minutes is dropped', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)

    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs - 1000)
    expect(cancels(ben)).toEqual([])
    // Traffic keeps it alive.
    transfers.signal(ben, transferId, { kind: 'offer', sdp: 'v=0' })
    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs - 1000)
    expect(cancels(ben)).toEqual([])

    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs)
    expect(cancels(ben)).toEqual([{ id: transferId, reason: 'failed' }])
    expect(cancels(cat)).toEqual([{ id: transferId, reason: 'failed' }])
    expect(transfers.signal(ben, transferId, { kind: 'end-of-candidates' })).toMatchObject({
      ok: false,
      code: 'not_found',
    })
  })

  it('a transfer whose answer was forwarded is not dropped by the setup timeout', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.signal(cat, transferId, { kind: 'offer', sdp: 'v=0' })
    transfers.signal(ben, transferId, { kind: 'answer', sdp: 'v=0' })

    // A direct download can take longer than setup; no more signaling is needed once it runs.
    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs * 3)
    expect(cancels(ben)).toEqual([])
    expect(cancels(cat)).toEqual([])

    // It still ends normally, and the relay fallback still works.
    expect(transfers.relay(cat, transferId)).toEqual({ ok: true })
    expect(transfers.done(cat, transferId)).toEqual({ ok: true })
    expect(frames(ben, 'file:done')).toEqual([{ type: 'file:done', transferId }])
  })

  it('a transfer whose relay is running is kept until the relay ends', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.relay(cat, transferId)
    transfers.relayStarted(transferId)

    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs * 3)
    expect(cancels(ben)).toEqual([])
    expect(cancels(cat)).toEqual([])

    transfers.relayEnded(transferId)
    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs * 2)
    expect(cancels(ben)).toEqual([{ id: transferId, reason: 'failed' }])
  })

  it('relay gives each side its own one-use ticket', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben', undefined, '10.0.0.1')
    const cat = join('Cat', undefined, '10.0.0.2')
    const transferId = uid()
    transfers.request(cat, share(ben, 4321), transferId)

    expect(transfers.relay(cat, transferId)).toEqual({ ok: true })

    const [forBen] = frames(ben, 'file:relay-ticket')
    const [forCat] = frames(cat, 'file:relay-ticket')
    expect(forBen?.transferId).toBe(transferId)
    expect(forCat?.transferId).toBe(transferId)
    expect(forBen?.ticket).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(forCat?.ticket).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(forBen?.ticket).not.toBe(forCat?.ticket)

    expect(transfers.takeTicket(forBen?.ticket ?? '')).toEqual({
      transferId,
      side: 'holder',
      size: 4321,
      ip: '10.0.0.1',
    })
    expect(transfers.takeTicket(forBen?.ticket ?? '')).toBeUndefined()
    expect(transfers.takeTicket(forCat?.ticket ?? '')).toEqual({
      transferId,
      side: 'requester',
      size: 4321,
      ip: '10.0.0.2',
    })
    expect(transfers.takeTicket('nope')).toBeUndefined()
  })

  it('a ticket expires after 30 seconds', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.relay(ben, transferId)
    const ticket = frames(cat, 'file:relay-ticket')[0]?.ticket ?? ''

    vi.advanceTimersByTime(FILE_LIMITS.relayTicketTtlMs + 1)
    expect(transfers.takeTicket(ticket)).toBeUndefined()
  })

  it('a ticket stops working once its transfer is over', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.relay(cat, transferId)
    const ticket = frames(ben, 'file:relay-ticket')[0]?.ticket ?? ''

    transfers.cancel(cat, transferId, 'failed')
    expect(transfers.takeTicket(ticket)).toBeUndefined()
  })

  it('both sides asking for the relay get one pair of tickets', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)

    transfers.relay(cat, transferId)
    transfers.relay(ben, transferId)

    expect(frames(ben, 'file:relay-ticket')).toHaveLength(1)
    expect(frames(cat, 'file:relay-ticket')).toHaveLength(1)
  })

  it('no new tickets are issued while the transfer is relaying', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.relay(cat, transferId)
    transfers.relayStarted(transferId)

    // Asking again while the tickets are valid changes nothing; once they have lapsed it is refused.
    expect(transfers.relay(ben, transferId)).toEqual({ ok: true })
    vi.advanceTimersByTime(FILE_LIMITS.relayTicketTtlMs + 1)
    expect(transfers.relay(cat, transferId)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(transfers.relay(ben, transferId)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(frames(ben, 'file:relay-ticket')).toHaveLength(1)
    expect(frames(cat, 'file:relay-ticket')).toHaveLength(1)

    // Once its relay has ended, it is a transfer like any other again.
    transfers.relayEnded(transferId)
    expect(transfers.relay(cat, transferId)).toEqual({ ok: true })
    expect(frames(ben, 'file:relay-ticket')).toHaveLength(2)
  })

  it('says when a transfer ends, whatever the reason', () => {
    const { rooms, transfers, ana, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const ended: string[] = []
    transfers.events.transferEnded.add((id) => {
      ended.push(id)
    })
    const messageId = share(ben)
    const [cancelled, finished, left, timedOut] = [uid(), uid(), uid(), uid()]

    transfers.request(cat, messageId, cancelled)
    transfers.cancel(cat, cancelled, 'cancelled')
    expect(ended).toEqual([cancelled])

    transfers.request(cat, messageId, finished)
    transfers.done(ben, finished)
    expect(ended).toEqual([cancelled, finished])

    transfers.request(dan, messageId, left)
    rooms.disconnect(dan)
    expect(ended).toEqual([cancelled, finished, left])

    transfers.request(cat, messageId, timedOut)
    vi.advanceTimersByTime(FILE_LIMITS.setupTimeoutMs + 10_000)
    expect(ended).toEqual([cancelled, finished, left, timedOut])

    // The room ending ends what is left in it.
    const inRoom = uid()
    transfers.request(cat, share(ben), inRoom)
    rooms.deleteRoom(ana)
    expect(ended).toEqual([cancelled, finished, left, timedOut, inRoom])
  })

  it('reset forgets every transfer and ticket, saying so for each', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const ended: string[] = []
    transfers.events.transferEnded.add((id) => {
      ended.push(id)
    })
    const messageId = share(ben)
    const [a, b] = [uid(), uid()]
    transfers.request(cat, messageId, a)
    transfers.request(cat, messageId, b)
    transfers.relay(cat, a)
    const ticket = frames(ben, 'file:relay-ticket')[0]?.ticket ?? ''

    transfers.reset()

    expect(ended.sort()).toEqual([a, b].sort())
    expect(transfers.takeTicket(ticket)).toBeUndefined()
    expect(transfers.signal(ben, a, { kind: 'end-of-candidates' })).toMatchObject({
      ok: false,
      code: 'not_found',
    })
    // Nothing is sent to anyone: the connections are what went away.
    expect(cancels(ben)).toEqual([])
    expect(cancels(cat)).toEqual([])
    // And the service keeps working.
    expect(transfers.request(cat, messageId, uid())).toEqual({ ok: true })
  })

  it('relay from someone outside the transfer is forbidden', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    expect(transfers.relay(dan, transferId)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(frames(ben, 'file:relay-ticket')).toEqual([])
  })

  it('cancel and done are forwarded and end the transfer', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const dan = join('Dan')
    const messageId = share(ben)

    const cancelled = uid()
    transfers.request(cat, messageId, cancelled)
    expect(transfers.cancel(dan, cancelled, 'cancelled')).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(transfers.cancel(cat, cancelled, 'cancelled')).toEqual({ ok: true })
    expect(cancels(ben)).toEqual([{ id: cancelled, reason: 'cancelled' }])
    expect(cancels(cat)).toEqual([])
    expect(transfers.cancel(cat, cancelled, 'cancelled')).toMatchObject({
      ok: false,
      code: 'not_found',
    })

    const finished = uid()
    transfers.request(cat, messageId, finished)
    expect(transfers.done(ben, finished)).toEqual({ ok: true })
    expect(frames(cat, 'file:done')).toEqual([{ type: 'file:done', transferId: finished }])
    expect(frames(ben, 'file:done')).toEqual([])
    expect(transfers.done(ben, finished)).toMatchObject({ ok: false, code: 'not_found' })

    const busy = uid()
    transfers.request(cat, messageId, busy)
    transfers.cancel(ben, busy, 'busy')
    expect(cancels(cat)).toEqual([{ id: busy, reason: 'busy' }])
  })

  it('transfers never cross rooms', () => {
    const a = fresh()
    const ben = a.join('Ben')
    const messageId = a.share(ben)
    const cat = a.join('Cat')
    const transferId = uid()
    expect(a.transfers.request(cat, messageId, transferId)).toEqual({ ok: true })

    // A member of another room (same server, same services).
    const outsider = fakeConn('Out')
    a.rooms.create(outsider, undefined)
    expect(a.transfers.request(outsider, messageId, uid())).toMatchObject({
      ok: false,
      code: 'not_found',
    })
    const offer = { kind: 'offer', sdp: 'v=0' } as const
    expect(a.transfers.signal(outsider, transferId, offer)).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(a.transfers.cancel(outsider, transferId, 'cancelled')).toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    expect(a.transfers.done(outsider, transferId)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(a.transfers.relay(outsider, transferId)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(frames(ben, 'file:signal')).toEqual([])
    expect(frames(cat, 'file:signal')).toEqual([])
    expect(frames(ben, 'file:cancel')).toEqual([])
  })

  it('never puts a server connection id in a frame', () => {
    const { transfers, join, share } = fresh()
    const ben = join('Ben')
    const cat = join('Cat')
    const transferId = uid()
    transfers.request(cat, share(ben), transferId)
    transfers.signal(ben, transferId, { kind: 'offer', sdp: 'v=0' })
    transfers.relay(cat, transferId)
    for (const c of [ben, cat]) {
      for (const m of c.sent) expect(JSON.stringify(m)).not.toMatch(/"(conn|connId|holder)/)
    }
  })

  it('dispose stops the sweep timer', () => {
    const { rooms, chat } = fresh()
    const before = vi.getTimerCount()
    const extra = new FileTransferService(rooms, chat, { event: () => undefined })
    expect(vi.getTimerCount()).toBe(before + 1)
    extra.dispose()
    expect(vi.getTimerCount()).toBe(before)
  })
})
