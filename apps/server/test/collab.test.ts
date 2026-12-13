import { afterEach, describe, expect, it } from 'vitest'
import { LIMITS, TAB_TEXT_FIELD, collabDocName } from '@codeshare/shared'
import { CollabClient, eventually, type OpenTab } from './collabHelpers'
import { sleep, startServer, testId, TestClient, type TestServer } from './helpers'

let server: TestServer | undefined
const clients: TestClient[] = []
const collabs: CollabClient[] = []

afterEach(async () => {
  for (const c of collabs.splice(0)) c.destroy()
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server?.close()
  server = undefined
})

async function client(name: string): Promise<{ control: TestClient; token: string }> {
  if (!server) throw new Error('no server')
  const control = await TestClient.ready(server.wsUrl, name)
  clients.push(control)
  return { control, token: '' }
}

function collab(): CollabClient {
  if (!server) throw new Error('no server')
  const c = new CollabClient(server.httpUrl)
  collabs.push(c)
  return c
}

/** Ana hosts, Ben owns a tab, Cat is another member. Everyone has a session token. */
async function setup(content?: string) {
  server = await startServer()
  const ana = await client('Ana')
  const created = await ana.control.createRoom()
  const code = created.state.code
  ana.token = created.sessionToken
  const ben = await client('Ben')
  ben.token = (await ben.control.joinRoom(code)).sessionToken
  const cat = await client('Cat')
  cat.token = (await cat.control.joinRoom(code)).sessionToken

  const tabId = testId()
  ben.control.send({
    type: 'tab:create',
    id: tabId,
    title: 'main.ts',
    language: 'typescript',
    ...(content !== undefined ? { content } : {}),
  })
  await ben.control.next('tab:created')
  await cat.control.next('tab:created')
  await ana.control.next('tab:created')

  const open = (who: { token: string }): Promise<OpenTab> =>
    collab().openTab(code, tabId, who.token)
  return { code, tabId, ana, ben, cat, open }
}

function serverText(code: string, tabId: string): string | undefined {
  return server?.app.collab.hocuspocus.documents
    .get(collabDocName(code, tabId))
    ?.getText(TAB_TEXT_FIELD)
    .toString()
}

async function lock(owner: TestClient, observer: TestClient, tabId: string, locked: boolean) {
  owner.send({ type: locked ? 'tab:lock' : 'tab:unlock', id: tabId })
  const { tab } = await observer.next('tab:updated')
  expect(tab.lockedBy !== undefined).toBe(locked)
}

describe('/collab', () => {
  it('syncs edits between members in real time', async () => {
    const { ben, cat, open } = await setup()
    const benTab = await open(ben)
    const catTab = await open(cat)
    benTab.text.insert(0, 'const x = 1')
    await eventually(() => {
      expect(catTab.text.toString()).toBe('const x = 1')
    })
    catTab.text.insert(catTab.text.length, '\nconst y = 2')
    await eventually(() => {
      expect(benTab.text.toString()).toBe('const x = 1\nconst y = 2')
    })
  })

  it('seeds a new tab with its starting content', async () => {
    const { cat, open } = await setup('print("hi")')
    const catTab = await open(cat)
    await eventually(() => {
      expect(catTab.text.toString()).toBe('print("hi")')
    })
  })

  it('keeps tab content after every editor disconnects', async () => {
    const { code, tabId, ben, cat, open } = await setup()
    const first = await open(ben)
    first.text.insert(0, 'kept')
    await eventually(() => {
      expect(serverText(code, tabId)).toBe('kept')
    })
    for (const c of collabs.splice(0)) c.destroy()
    await sleep(150)
    const later = await open(cat)
    expect(later.text.toString()).toBe('kept')
  })

  it('refuses unknown tokens, other rooms and missing tabs', async () => {
    const { code, tabId, ben } = await setup()
    await expect(collab().openTab(code, tabId, 'A'.repeat(43))).rejects.toThrow('denied')
    await expect(collab().openTab(code, testId(), ben.token)).rejects.toThrow('denied')

    // A member of another room can't open this room's tab with their own token.
    const eve = await client('Eve')
    const other = await eve.control.createRoom()
    await expect(collab().openTab(code, tabId, other.sessionToken)).rejects.toThrow('denied')
  })

  describe('locks (server-side enforcement, §8)', () => {
    it("never delivers a non-owner's edit to a locked tab to anyone", async () => {
      const { code, tabId, ana, ben, cat, open } = await setup()
      const benTab = await open(ben)
      benTab.text.insert(0, 'owner text')
      await lock(ben.control, ana.control, tabId, true)

      const anaTab = await open(ana) // observer
      const catTab = await open(cat) // connects while locked → read-only from the start
      await eventually(() => {
        expect(catTab.text.toString()).toBe('owner text')
      })

      // Cat bypasses the UI and edits the Y.Doc directly.
      catTab.text.insert(0, 'HACKED ')
      await eventually(() => {
        expect(catTab.rejections).toContain('locked')
      })
      await sleep(200)
      expect(anaTab.text.toString()).toBe('owner text')
      expect(benTab.text.toString()).toBe('owner text')
      expect(serverText(code, tabId)).toBe('owner text')

      // The owner can still edit, and everyone gets it.
      benTab.text.insert(benTab.text.length, '!')
      await eventually(() => {
        expect(anaTab.text.toString()).toBe('owner text!')
      })
    })

    it('applies a lock to connections that were already open, and lifts it on unlock', async () => {
      const { code, tabId, ana, ben, cat, open } = await setup()
      const benTab = await open(ben)
      const anaTab = await open(ana)
      const catTab = await open(cat)
      catTab.text.insert(0, 'before ')
      await eventually(() => {
        expect(anaTab.text.toString()).toBe('before ')
      })

      await lock(ben.control, cat.control, tabId, true)
      catTab.text.insert(catTab.text.length, 'during')
      await eventually(() => {
        expect(catTab.rejections).toContain('locked')
      })
      await sleep(200)
      expect(anaTab.text.toString()).toBe('before ')
      expect(benTab.text.toString()).toBe('before ')
      expect(serverText(code, tabId)).toBe('before ')

      // After unlocking, a freshly loaded copy can write again.
      await lock(ben.control, cat.control, tabId, false)
      const fresh = await open(cat)
      expect(fresh.text.toString()).toBe('before ')
      fresh.text.insert(fresh.text.length, 'after')
      await eventually(() => {
        expect(anaTab.text.toString()).toBe('before after')
      })
    })

    it('lets the host force-unlock', async () => {
      const { tabId, ana, ben, cat, open } = await setup()
      const anaTab = await open(ana)
      await lock(ben.control, cat.control, tabId, true)
      ana.control.send({ type: 'tab:unlock', id: tabId })
      await cat.control.next('tab:updated')
      const catTab = await open(cat)
      catTab.text.insert(0, 'free')
      await eventually(() => {
        expect(anaTab.text.toString()).toBe('free')
      })
    })
  })

  it('refuses edits that would push a tab past 1 MB', async () => {
    const { code, tabId, ana, ben, open } = await setup()
    const benTab = await open(ben)
    const anaTab = await open(ana)
    benTab.text.insert(0, 'small')
    await eventually(() => {
      expect(anaTab.text.toString()).toBe('small')
    })

    benTab.text.insert(5, 'x'.repeat(LIMITS.maxTabBytes))
    await eventually(() => {
      expect(benTab.rejections).toContain('too_large')
    })
    await sleep(200)
    expect(anaTab.text.toString()).toBe('small')
    expect(serverText(code, tabId)).toBe('small')

    // The same connection can keep making normal edits afterwards (fresh copy).
    const again = await open(ben)
    again.text.insert(0, 'ok ')
    await eventually(() => {
      expect(anaTab.text.toString()).toBe('ok small')
    })
  })

  it('rewrites presence with the real member identity (no spoofing, no CSS injection)', async () => {
    const { ana, cat, open } = await setup()
    const anaTab = await open(ana)
    const catTab = await open(cat)
    catTab.provider.awareness?.setLocalState({
      user: { name: 'Ana', memberId: 'xxxxxxxxxxxxxxxx', color: 'red;background:url(//evil)' },
      cursor: { anchor: { type: null, tname: null, item: null, assoc: 0 }, head: {} },
      extra: 'dropped',
    })
    const catClientId = catTab.doc.clientID
    await eventually(() => {
      const state = anaTab.provider.awareness?.getStates().get(catClientId) as
        | {
            user: { name: string; color: string; memberId: string }
            cursor?: unknown
            extra?: unknown
          }
        | undefined
      expect(state?.user).toMatchObject({ name: 'Cat' })
      expect(state?.user.color).toMatch(/^#[0-9a-f]{6}$/i)
      expect(state?.user.memberId).not.toBe('xxxxxxxxxxxxxxxx')
      expect(state?.cursor).toBeDefined()
      expect(state?.extra).toBeUndefined()
    })
  })

  it('cuts off a tab when it is closed', async () => {
    const { code, tabId, ben, cat, open } = await setup()
    await open(cat)
    ben.control.send({ type: 'tab:close', id: tabId })
    await cat.control.next('tab:closed')
    await eventually(() => {
      expect(server?.app.collab.hocuspocus.documents.has(collabDocName(code, tabId))).toBe(false)
    })
    await expect(collab().openTab(code, tabId, cat.token)).rejects.toThrow('denied')
  })

  it('cuts off a member who leaves the room', async () => {
    const { code, tabId, ana, cat, open } = await setup()
    const catTab = await open(cat)
    const anaTab = await open(ana)
    cat.control.send({ type: 'room:leave' })
    await ana.control.next('member:left')
    await sleep(100)
    catTab.text.insert(0, 'ghost')
    await sleep(300)
    expect(anaTab.text.toString()).toBe('')
    expect(serverText(code, tabId)).toBe('')
    await expect(collab().openTab(code, tabId, cat.token)).rejects.toThrow('denied')
  })

  it('cuts off a member the host removes', async () => {
    const { code, tabId, ana, cat, open } = await setup()
    const catTab = await open(cat)
    const anaTab = await open(ana)
    const catId = (await cat.control.joinRoom(code)).state.you
    ana.control.send({ type: 'admin:remove', memberId: catId, blockIp: false })
    await cat.control.next('removed')
    await sleep(100)
    catTab.text.insert(0, 'ghost')
    await sleep(300)
    expect(anaTab.text.toString()).toBe('')
    expect(serverText(code, tabId)).toBe('')
    await expect(collab().openTab(code, tabId, cat.token)).rejects.toThrow('denied')
  })

  it('frees all documents when the room ends', async () => {
    const { code, tabId, ben, open } = await setup()
    await open(ben)
    server?.app.rooms.destroy(code, 'test')
    await eventually(() => {
      expect(server?.app.collab.hocuspocus.documents.has(collabDocName(code, tabId))).toBe(false)
    })
  })
})
