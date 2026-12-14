import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { publicIdSchema } from '@codeshare/shared'
import { derivePublicId } from '../src/crypto'
import { startServer, TestClient, type TestServer } from './helpers'

/*
 * Public ids (the "your people" feature): one per user, the same in every room, and shared only
 * between a room's host and its members.
 */

let server: TestServer | undefined
const clients: TestClient[] = []

async function client(name: string, id?: string) {
  server ??= await startServer()
  const c = await TestClient.ready(server.wsUrl, name, {}, id)
  clients.push(c)
  return c
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

describe('derivePublicId', () => {
  it('is a UUID (version 8), stable, and different per client', () => {
    const a = randomUUID()
    const id = derivePublicId(a)
    expect(publicIdSchema.safeParse(id).success).toBe(true)
    expect(id.charAt(14)).toBe('8')
    expect(derivePublicId(a)).toBe(id)
    expect(derivePublicId(randomUUID())).not.toBe(id)
    expect(id).not.toBe(a)
  })
})

describe('welcome', () => {
  it('tells each client its public id, the same on every connection', async () => {
    const clientId = randomUUID()
    server = await startServer()
    const first = await TestClient.connect(server.wsUrl, {}, clientId)
    clients.push(first)
    first.send({ type: 'hello', clientId, name: 'Ana' })
    const w1 = await first.next('welcome')
    expect(w1.publicId).toBe(derivePublicId(clientId))

    const second = await TestClient.connect(server.wsUrl, {}, clientId)
    clients.push(second)
    second.send({ type: 'hello', clientId, name: 'Ana' })
    expect((await second.next('welcome')).publicId).toBe(w1.publicId)
  })
})

describe('who sees which public ids', () => {
  it('the host sees everyone’s; members see only the host’s and their own', async () => {
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    const benJoined = await ben.joinRoom(state.code)
    const cara = await client('Cara')
    const caraJoined = await cara.joinRoom(state.code)

    const pid = (c: TestClient) => derivePublicId(c.clientId)

    // Host: every member's id, in the live events too.
    const benEvent = await ana.next('member:joined')
    const caraEvent = await ana.next('member:joined')
    expect(benEvent.member.publicId).toBe(pid(ben))
    expect(caraEvent.member.publicId).toBe(pid(cara))

    // Members: the host's and their own, never each other's.
    const byName = (members: { name: string; publicId?: string | undefined }[]) =>
      Object.fromEntries(members.map((m) => [m.name, m.publicId]))
    expect(byName(benJoined.state.members)).toEqual({ Ana: pid(ana), Ben: pid(ben) })
    expect(byName(caraJoined.state.members)).toEqual({
      Ana: pid(ana),
      Ben: undefined,
      Cara: pid(cara),
    })
    const caraForBen = await ben.next('member:joined')
    expect(caraForBen.member.name).toBe('Cara')
    expect(caraForBen.member.publicId).toBeUndefined()

    // Nothing anywhere in the members' traffic carries the other member's id.
    ben.send({ type: 'me:rename', name: 'Benny' })
    await cara.next('member:updated')
    expect(ben.raw.join('\n')).not.toContain(pid(cara))
    expect(cara.raw.join('\n')).not.toContain(pid(ben))
  })

  it('a new host learns the members’ ids, and members learn the new host’s', async () => {
    const ana = await client('Ana')
    const { state } = await ana.createRoom()
    const ben = await client('Ben')
    const benJoined = await ben.joinRoom(state.code)
    const cara = await client('Cara')
    await cara.joinRoom(state.code)
    await ben.next('member:joined')

    const benId = benJoined.state.you
    ana.send({ type: 'admin:transfer-host', memberId: benId })

    const forBen = await ben.next('host:changed')
    expect(forBen.view.viewerRole).toBe('host')
    const benSees = Object.fromEntries(forBen.view.members.map((m) => [m.name, m.publicId]))
    expect(benSees.Cara).toBe(derivePublicId(cara.clientId))
    expect(benSees.Ana).toBe(derivePublicId(ana.clientId))

    const forCara = await cara.next('host:changed')
    const caraSees = Object.fromEntries(forCara.view.members.map((m) => [m.name, m.publicId]))
    expect(caraSees.Ben).toBe(derivePublicId(ben.clientId))
    // Ana is now a regular member: Cara no longer gets her id.
    expect(caraSees.Ana).toBeUndefined()
  })
})
