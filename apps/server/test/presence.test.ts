import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { PresenceEntry } from '@codeshare/shared'
import { derivePublicId } from '../src/crypto'
import { startServer, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

async function client(name: string, clientId?: string) {
  server ??= await startServer()
  const c = await TestClient.ready(server.wsUrl, name, {}, clientId)
  clients.push(c)
  return c
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

const pid = (c: TestClient) => derivePublicId(c.clientId)

/** Follows `people` and returns the server's full answer. */
async function follow(c: TestClient, people: TestClient[], visible = true) {
  c.send({ type: 'presence:sync', people: people.map(pid), visible })
  return (await c.next('presence:update')).people
}

/** The next presence change `c` hears about. */
async function nextChange(c: TestClient): Promise<PresenceEntry> {
  const { people } = await c.next('presence:update')
  expect(people).toHaveLength(1)
  return people[0] as PresenceEntry
}

describe('presence', () => {
  it('people who follow each other see each other online', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')

    expect(await follow(ana, [ben])).toEqual([{ publicId: pid(ben), status: 'offline' }])
    expect(await follow(ben, [ana])).toEqual([
      { publicId: pid(ana), status: 'online', name: 'Ana' },
    ])
    expect(await nextChange(ana)).toEqual({ publicId: pid(ben), status: 'online', name: 'Ben' })
  })

  it('following someone who doesn’t follow you back shows them offline, with no name', async () => {
    const ana = await client('Ana')
    const cara = await client('Cara')
    await follow(ana, [])
    expect(await follow(cara, [ana])).toEqual([{ publicId: pid(ana), status: 'offline' }])
    await ana.expectNone('presence:update')
    expect(ana.raw.join('\n')).not.toContain(pid(cara))
  })

  it('a connection that never synced is not seen', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    expect(await follow(ana, [ben])).toEqual([{ publicId: pid(ben), status: 'offline' }])
  })

  it('shows "in a room" while someone is in a room', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    await follow(ana, [ben])
    await follow(ben, [ana])
    await nextChange(ana)

    await ben.createRoom()
    // Ben hosts it, and rooms are listed by default: Ana may join (see joinPerson.test.ts).
    expect(await nextChange(ana)).toEqual({
      publicId: pid(ben),
      status: 'in-room',
      name: 'Ben',
      joinable: true,
    })
    ben.send({ type: 'room:leave' })
    expect(await nextChange(ana)).toEqual({ publicId: pid(ben), status: 'online', name: 'Ben' })
  })

  it('"Appear offline" hides you, but you still see others', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    await follow(ana, [ben])
    await follow(ben, [ana])
    await nextChange(ana)

    expect(await follow(ben, [ana], false)).toEqual([
      { publicId: pid(ana), status: 'online', name: 'Ana' },
    ])
    expect(await nextChange(ana)).toEqual({ publicId: pid(ben), status: 'offline' })
    await follow(ben, [ana], true)
    expect((await nextChange(ana)).status).toBe('online')
  })

  it('unfollowing hides you from that person', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    await follow(ana, [ben])
    await follow(ben, [ana])
    await nextChange(ana)
    await follow(ben, [])
    expect(await nextChange(ana)).toEqual({ publicId: pid(ben), status: 'offline' })
  })

  it('goes offline when the last connection closes, not before', async () => {
    const benId = randomUUID()
    const ana = await client('Ana')
    const ben1 = await client('Ben', benId)
    const ben2 = await client('Ben', benId)
    await follow(ana, [ben1])
    await follow(ben1, [ana])
    await nextChange(ana)
    await follow(ben2, [ana])

    await ben1.close()
    await ana.expectNone('presence:update')
    await ben2.close()
    expect(await nextChange(ana)).toEqual({ publicId: pid(ben1), status: 'offline' })
  })

  it('a rename reaches the people who see you', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    await follow(ana, [ben])
    await follow(ben, [ana])
    await nextChange(ana)
    ben.send({ type: 'me:rename', name: 'Benjamin' })
    expect(await nextChange(ana)).toEqual({
      publicId: pid(ben),
      status: 'online',
      name: 'Benjamin',
    })
  })

  it('requires hello, and limits how often the list is sent', async () => {
    server = await startServer()
    const raw = await TestClient.connect(server.wsUrl)
    clients.push(raw)
    raw.send({ type: 'presence:sync', people: [], visible: true })
    expect((await raw.next('room:error')).code).toBe('hello_required')

    const ana = await client('Ana')
    for (let i = 0; i < 20; i++) await follow(ana, [])
    ana.send({ type: 'presence:sync', people: [], visible: true })
    const err = await ana.next('room:error')
    expect(err).toMatchObject({ code: 'rate_limited', requestType: 'presence:sync' })
  })
})
