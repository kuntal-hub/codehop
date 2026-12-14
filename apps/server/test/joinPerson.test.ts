import { afterEach, describe, expect, it } from 'vitest'
import type { PresenceEntry, RoomSettings } from '@codeshare/shared'
import { derivePublicId } from '../src/crypto'
import { startServer, TestClient, type TestServer } from './helpers'

/* Step 4 of "your people": joining the room one of your people hosts, and the `listed` switch. */

let server: TestServer | undefined
const clients: TestClient[] = []

async function client(name: string) {
  server ??= await startServer()
  const c = await TestClient.ready(server.wsUrl, name)
  clients.push(c)
  return c
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

const pid = (c: TestClient) => derivePublicId(c.clientId)

async function follow(a: TestClient, people: TestClient[], visible = true) {
  a.send({ type: 'presence:sync', people: people.map(pid), visible })
  await a.next('presence:update')
}

async function nextChange(c: TestClient): Promise<PresenceEntry> {
  const { people } = await c.next('presence:update')
  return people[0] as PresenceEntry
}

/** Ana and Ben follow each other; Ana opens a room with `settings`. */
async function setup(settings?: Partial<RoomSettings>) {
  const ana = await client('Ana')
  const ben = await client('Ben')
  await follow(ana, [ben])
  await follow(ben, [ana])
  await ana.next('presence:update')
  const { state } = await ana.createRoom(settings)
  const seen = await nextChange(ben)
  return { ana, ben, code: state.code, seen }
}

describe('joining one of your people', () => {
  it('joins the listed room they host', async () => {
    const { ben, code, seen } = await setup()
    expect(seen).toMatchObject({ status: 'in-room', joinable: true })
    ben.send({ type: 'room:join-person', publicId: seen.publicId })
    expect((await ben.next('room:joined')).state.code).toBe(code)
  })

  it('asks the host first in "ask" mode', async () => {
    const { ana, ben, code, seen } = await setup({ joinMode: 'ask' })
    ben.send({ type: 'room:join-person', publicId: seen.publicId })
    expect((await ben.next('room:waiting')).code).toBe(code)
    expect((await ana.next('join:request')).request.name).toBe('Ben')
  })

  it('an unlisted room can’t be joined this way, and switching updates presence', async () => {
    const { ana, ben, seen } = await setup({ listed: false })
    expect(seen).toEqual({ publicId: pid(ana), status: 'in-room', name: 'Ana' })
    ben.send({ type: 'room:join-person', publicId: pid(ana) })
    expect(await ben.next('room:error')).toMatchObject({
      code: 'not_found',
      requestType: 'room:join-person',
    })

    ana.send({ type: 'admin:update-settings', settings: { listed: true } })
    expect((await nextChange(ben)).joinable).toBe(true)
    ana.send({ type: 'admin:update-settings', settings: { joinMode: 'ask' } })
    await ben.expectNone('presence:update') // still listed: a partial update keeps it
    ana.send({ type: 'admin:update-settings', settings: { listed: false } })
    expect((await nextChange(ben)).joinable).toBeUndefined()
  })

  it('only the host’s room counts', async () => {
    const { ana, ben, code } = await setup()
    const cara = await client('Cara')
    await follow(cara, [ben])
    await follow(ben, [ana, cara])
    await cara.joinRoom(code)
    expect(await nextChange(ben)).toEqual({ publicId: pid(cara), status: 'in-room', name: 'Cara' })
    ben.send({ type: 'room:join-person', publicId: pid(cara) })
    expect((await ben.next('room:error')).code).toBe('not_found')
  })

  it('follows the host role', async () => {
    const { ana, ben, code } = await setup()
    const cara = await client('Cara')
    const joined = await cara.joinRoom(code)
    ana.send({ type: 'admin:transfer-host', memberId: joined.state.you })
    expect(await nextChange(ben)).toEqual({ publicId: pid(ana), status: 'in-room', name: 'Ana' })
  })

  it('needs both to see each other', async () => {
    const { ana, ben } = await setup()
    await follow(ana, [ben], false) // Ana appears offline
    await nextChange(ben)
    ben.send({ type: 'room:join-person', publicId: pid(ana) })
    expect((await ben.next('room:error')).code).toBe('not_found')

    const cara = await client('Cara') // follows Ana, but Ana doesn't follow her
    await follow(ana, [ben])
    await follow(cara, [ana])
    cara.send({ type: 'room:join-person', publicId: pid(ana) })
    expect((await cara.next('room:error')).code).toBe('not_found')
  })
})
