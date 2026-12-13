import { afterEach, describe, expect, it } from 'vitest'
import { LIMITS } from '@codeshare/shared'
import type { ServerConfig } from '../src/config'
import { sleep, startServer, testId, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

async function client(name: string, id?: string): Promise<TestClient> {
  if (!server) throw new Error('no server')
  const c = await TestClient.ready(server.wsUrl, name, {}, id)
  clients.push(c)
  return c
}

/** Ana hosts; Ben and Cat are members. */
async function room(overrides: Partial<ServerConfig> = {}) {
  server = await startServer(overrides)
  const ana = await client('Ana')
  const { state } = await ana.createRoom()
  const ben = await client('Ben')
  const benJoined = await ben.joinRoom(state.code)
  const cat = await client('Cat')
  await cat.joinRoom(state.code)
  return { code: state.code, ana, ben, cat, benId: benJoined.state.you }
}

async function createTab(c: TestClient, title = 'main.ts') {
  const id = testId()
  c.send({ type: 'tab:create', id, title, language: 'typescript' })
  for (;;) {
    const { tab } = await c.next('tab:created')
    if (tab.id === id) return tab
  }
}

describe('tabs', () => {
  it('creates a tab owned by its creator and tells everyone', async () => {
    const { ana, ben, cat, benId } = await room()
    const tab = await createTab(ben)
    expect(tab).toMatchObject({ title: 'main.ts', language: 'typescript', ownerId: benId })
    expect(tab.lockedBy).toBeUndefined()
    expect((await ana.next('tab:created')).tab).toEqual(tab)
    expect((await cat.next('tab:created')).tab).toEqual(tab)
    // Never leaks the owner's private clientId.
    expect(ana.raw.join('\n')).not.toContain(ben.clientId)
  })

  it('includes tabs in the joined state for late joiners', async () => {
    const { code, ben } = await room()
    const tab = await createTab(ben)
    const dan = await client('Dan')
    const { state } = await dan.joinRoom(code)
    expect(state.tabs).toEqual([tab])
  })

  it('treats a resent create as an acknowledgement, and refuses a stolen id', async () => {
    const { ana, ben } = await room()
    const tab = await createTab(ben)
    await ana.next('tab:created')
    ben.send({ type: 'tab:create', id: tab.id, title: 'other', language: 'go' })
    expect((await ben.next('tab:created')).tab).toEqual(tab)
    await ana.expectNone('tab:created')
    ana.send({ type: 'tab:create', id: tab.id, title: 'x', language: 'go' })
    expect((await ana.next('room:error')).code).toBe('forbidden')
  })

  it(`caps a room at ${String(LIMITS.maxTabs)} tabs`, async () => {
    const { ben } = await room()
    for (let i = 0; i < LIMITS.maxTabs; i++) await createTab(ben, `t${String(i)}`)
    ben.send({ type: 'tab:create', id: testId(), title: 'one too many', language: 'go' })
    const err = await ben.next('room:error')
    expect(err).toMatchObject({ code: 'limit_reached', requestType: 'tab:create' })
  })

  it('lets anyone rename an unlocked tab, but only the owner a locked one', async () => {
    const { ana, ben, cat } = await room()
    const tab = await createTab(ben)
    cat.send({ type: 'tab:update-meta', id: tab.id, title: 'renamed.py', language: 'python' })
    expect((await ana.next('tab:updated')).tab).toMatchObject({
      title: 'renamed.py',
      language: 'python',
    })

    ben.send({ type: 'tab:lock', id: tab.id })
    await cat.next('tab:updated')
    cat.send({ type: 'tab:update-meta', id: tab.id, title: 'nope' })
    expect((await cat.next('room:error')).code).toBe('forbidden')
  })

  it('only the owner or the host can close a tab', async () => {
    const { ana, ben, cat } = await room()
    const tab = await createTab(ben)
    cat.send({ type: 'tab:close', id: tab.id })
    expect((await cat.next('room:error')).code).toBe('forbidden')

    const second = await createTab(ben, 'b.ts')
    ana.send({ type: 'tab:close', id: second.id }) // host
    expect((await cat.next('tab:closed')).id).toBe(second.id)
    ben.send({ type: 'tab:close', id: tab.id }) // owner
    expect((await cat.next('tab:closed')).id).toBe(tab.id)
    cat.send({ type: 'tab:lock', id: tab.id })
    expect((await cat.next('room:error')).code).toBe('not_found')
  })

  it('only the owner locks; the owner or host unlocks', async () => {
    const { ana, ben, cat, benId } = await room()
    const tab = await createTab(ben)
    cat.send({ type: 'tab:lock', id: tab.id })
    expect((await cat.next('room:error')).code).toBe('forbidden')
    ana.send({ type: 'tab:lock', id: tab.id }) // even the host may not lock someone else's tab
    expect((await ana.next('room:error')).code).toBe('forbidden')

    ben.send({ type: 'tab:lock', id: tab.id })
    expect((await cat.next('tab:updated')).tab.lockedBy).toBe(benId)
    cat.send({ type: 'tab:unlock', id: tab.id })
    expect((await cat.next('room:error')).code).toBe('forbidden')

    ana.send({ type: 'tab:unlock', id: tab.id }) // host force-unlock
    expect((await cat.next('tab:updated')).tab.lockedBy).toBeUndefined()
  })

  it('locks and unlocks all of the caller’s own tabs at once', async () => {
    const { ana, ben } = await room()
    const mine1 = await createTab(ben, 'a')
    const mine2 = await createTab(ben, 'b')
    const theirs = await createTab(ana, 'c')

    ben.send({ type: 'tab:lock-all' })
    const locked = [(await ana.next('tab:updated')).tab, (await ana.next('tab:updated')).tab]
    expect(locked.map((t) => t.id).sort()).toEqual([mine1.id, mine2.id].sort())
    expect(locked.every((t) => t.lockedBy !== undefined)).toBe(true)
    await ana.expectNone('tab:updated')
    expect(theirs.lockedBy).toBeUndefined()

    ben.send({ type: 'tab:unlock-all' })
    await ana.next('tab:updated')
    expect((await ana.next('tab:updated')).tab.lockedBy).toBeUndefined()
  })

  it('releases a lock once the owner has been gone for the release delay', async () => {
    const { ana, ben } = await room({ lockReleaseMs: 150 })
    const tab = await createTab(ben)
    ben.send({ type: 'tab:lock', id: tab.id })
    await ana.next('tab:updated')
    await ben.close()
    const update = await ana.next('tab:updated', 2000)
    expect(update.tab.lockedBy).toBeUndefined()
  })

  it('keeps the lock if the owner comes back in time', async () => {
    const { code, ana, ben } = await room({ lockReleaseMs: 300 })
    const tab = await createTab(ben)
    ben.send({ type: 'tab:lock', id: tab.id })
    await ana.next('tab:updated')
    await ben.close()
    const again = await client('Ben', ben.clientId)
    const { state } = await again.joinRoom(code)
    expect(state.tabs[0]?.lockedBy).toBeDefined()
    await sleep(450)
    await ana.expectNone('tab:updated')
  })
})
