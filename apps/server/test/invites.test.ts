import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { ServerConfig } from '../src/config'
import { derivePublicId } from '../src/crypto'
import { startServer, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

async function boot(overrides: Partial<ServerConfig> = {}) {
  server = await startServer(overrides)
}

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

/** Makes `a` follow `people` (and waits for the server's answer). */
async function follow(a: TestClient, people: TestClient[], visible = true) {
  a.send({ type: 'presence:sync', people: people.map(pid), visible })
  await a.next('presence:update')
}

/** Ana hosts a room; Ben is one of her people and follows her back. */
async function setup(settings?: { joinMode: 'auto' | 'ask' }) {
  const ana = await client('Ana')
  const ben = await client('Ben')
  await follow(ana, [ben])
  await follow(ben, [ana])
  await ana.next('presence:update') // Ben is online
  const { state } = await ana.createRoom(settings)
  await ben.next('presence:update') // Ana is in a room
  return { ana, ben, code: state.code }
}

describe('invites', () => {
  it('the host invites one of their people, who joins', async () => {
    const { ana, ben, code } = await setup()
    ana.send({ type: 'invite:send', to: pid(ben) })

    const received = await ben.next('invite:received')
    expect(received).toMatchObject({ fromName: 'Ana', fromPublicId: pid(ana) })
    expect(received.expiresAt).toBeGreaterThan(Date.now())
    expect(JSON.stringify(received)).not.toContain(code)
    expect(await ana.next('invite:status')).toMatchObject({ to: pid(ben), status: 'pending' })

    ben.send({ type: 'invite:accept', inviteId: received.inviteId })
    const joined = await ben.next('room:joined')
    expect(joined.state.code).toBe(code)
    expect(await ana.next('invite:status')).toEqual({
      type: 'invite:status',
      to: pid(ben),
      status: 'accepted',
    })
    expect((await ana.next('member:joined')).member.name).toBe('Ben')
  })

  it('an accepted invite skips "ask me first"', async () => {
    const { ana, ben } = await setup({ joinMode: 'ask' })
    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    ben.send({ type: 'invite:accept', inviteId })
    expect((await ben.next('room:joined')).state.viewerRole).toBe('member')
    await ana.expectNone('join:request')
  })

  it('only the host can invite', async () => {
    const { ana, ben, code } = await setup()
    const cara = await client('Cara')
    await cara.joinRoom(code)
    cara.send({ type: 'invite:send', to: pid(ben) })
    expect(await cara.next('room:error')).toMatchObject({
      code: 'forbidden',
      requestType: 'invite:send',
    })

    // Not in a room at all.
    ben.send({ type: 'invite:send', to: pid(ana) })
    expect((await ben.next('room:error')).code).toBe('not_in_room')
  })

  it('needs both to see each other', async () => {
    const ana = await client('Ana')
    const ben = await client('Ben')
    const cara = await client('Cara')
    await follow(ana, [ben, cara])
    await follow(ben, []) // doesn't follow Ana back
    await follow(cara, [ana], false) // appears offline
    await ana.createRoom()

    for (const target of [ben, cara]) {
      ana.send({ type: 'invite:send', to: pid(target) })
      expect((await ana.next('room:error')).code).toBe('not_found')
    }
    await ben.expectNone('invite:received')
    await cara.expectNone('invite:received')
  })

  it('declining tells the host and clears the invite in other tabs', async () => {
    const benId = randomUUID()
    const ana = await client('Ana')
    const ben = await client('Ben', benId)
    const ben2 = await client('Ben', benId)
    await follow(ana, [ben])
    await follow(ben, [ana])
    await follow(ben2, [ana])
    await ana.createRoom()

    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    expect((await ben2.next('invite:received')).inviteId).toBe(inviteId)
    await ana.next('invite:status')

    ben.send({ type: 'invite:decline', inviteId })
    expect((await ana.next('invite:status')).status).toBe('declined')
    expect((await ben2.next('invite:cancelled')).inviteId).toBe(inviteId)
  })

  it('accepting in one tab clears it in the others', async () => {
    const benId = randomUUID()
    const ana = await client('Ana')
    const ben = await client('Ben', benId)
    const ben2 = await client('Ben', benId)
    await follow(ana, [ben])
    await follow(ben, [ana])
    await follow(ben2, [ana])
    await ana.createRoom()
    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    await ben2.next('invite:received')

    ben.send({ type: 'invite:accept', inviteId })
    await ben.next('room:joined')
    expect((await ben2.next('invite:cancelled')).inviteId).toBe(inviteId)
    await ben.expectNone('invite:cancelled')
  })

  it('expires', async () => {
    await boot({ inviteTtlMs: 200 })
    const { ana, ben } = await setup()
    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    await ana.next('invite:status')

    expect((await ana.next('invite:status', 1000)).status).toBe('expired')
    expect((await ben.next('invite:cancelled')).inviteId).toBe(inviteId)
    ben.send({ type: 'invite:accept', inviteId })
    expect((await ben.next('room:error')).code).toBe('not_found')
  })

  it('ends with the room', async () => {
    const { ana, ben } = await setup()
    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    ana.send({ type: 'admin:delete-room' })
    expect((await ben.next('invite:cancelled')).inviteId).toBe(inviteId)
  })

  it('works only for the person invited', async () => {
    const { ana, ben } = await setup()
    const cara = await client('Cara')
    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    await ana.next('invite:status') // pending
    cara.send({ type: 'invite:accept', inviteId })
    expect((await cara.next('room:error')).code).toBe('not_found')
    cara.send({ type: 'invite:decline', inviteId })
    expect((await cara.next('room:error')).code).toBe('not_found')
    await ana.expectNone('invite:status', 100)
  })

  it('a new invite to the same person replaces the old one', async () => {
    const { ana, ben } = await setup()
    ana.send({ type: 'invite:send', to: pid(ben) })
    const first = await ben.next('invite:received')
    ana.send({ type: 'invite:send', to: pid(ben) })
    expect((await ben.next('invite:cancelled')).inviteId).toBe(first.inviteId)
    const second = await ben.next('invite:received')
    expect(second.inviteId).not.toBe(first.inviteId)
  })

  it('can’t invite someone who is already here', async () => {
    const { ana, ben, code } = await setup()
    await ben.joinRoom(code)
    ana.send({ type: 'invite:send', to: pid(ben) })
    expect(await ana.next('room:error')).toMatchObject({ code: 'forbidden' })
  })

  it('a removed member stays out, even when invited', async () => {
    const { ana, ben, code } = await setup()
    const joined = await ben.joinRoom(code)
    ana.send({ type: 'admin:remove', memberId: joined.state.you, blockIp: false })
    await ben.next('removed')

    ana.send({ type: 'invite:send', to: pid(ben) })
    const { inviteId } = await ben.next('invite:received')
    ben.send({ type: 'invite:accept', inviteId })
    expect((await ben.next('room:error')).code).toBe('blocked')
  })

  it('limits how many invites a socket sends', async () => {
    const { ana, ben } = await setup()
    for (let i = 0; i < 10; i++) {
      ana.send({ type: 'invite:send', to: pid(ben) })
      await ben.next('invite:received')
    }
    ana.send({ type: 'invite:send', to: pid(ben) })
    expect(await ana.next('room:error')).toMatchObject({
      code: 'rate_limited',
      requestType: 'invite:send',
    })
  })
})
