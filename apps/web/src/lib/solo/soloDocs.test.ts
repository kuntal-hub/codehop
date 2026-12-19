import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SoloDocs } from './soloDocs'

const A = '01HZX0000000000000000000AA'
const B = '01HZX0000000000000000000BB'

const broken = vi.hoisted(() => ({ on: false }))

// While `broken.on` is set, persistences behave as if the database could not be opened: `_db`
// rejects and 'synced' never fires (what y-indexeddb does in a blocked or unavailable database).
vi.mock('y-indexeddb', async (importOriginal) => {
  const real = await importOriginal<typeof import('y-indexeddb')>()
  class MaybeBroken extends real.IndexeddbPersistence {
    constructor(name: string, doc: import('yjs').Doc) {
      super(name, doc)
      if (broken.on) {
        this._db = Promise.reject(new Error('database unavailable'))
        this._db.catch(() => undefined)
        this.whenSynced = new Promise(() => undefined)
      }
    }
  }
  return { ...real, IndexeddbPersistence: MaybeBroken }
})

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  broken.on = false
})

const textOf = (docs: SoloDocs, id: string): string | undefined => docs.get(id)?.text.toString()

describe('SoloDocs', () => {
  it('keeps content across sessions', async () => {
    const a = new SoloDocs()
    await a.create(A, 'hello')
    a.get(A)?.text.insert(5, ' world')
    a.closeAll()

    const b = new SoloDocs()
    await b.load([A])
    expect(textOf(b, A)).toBe('hello world')
    b.closeAll()
  })

  it('get is synced and has no provider', async () => {
    const a = new SoloDocs()
    await a.create(A, 'x')
    const tab = a.get(A)
    expect(tab?.synced).toBe(true)
    expect(tab?.provider).toBeUndefined()
    expect(tab?.awareness.doc).toBe(tab?.doc)
    expect(a.get(B)).toBeUndefined()
    a.closeAll()
  })

  it('remove deletes stored content', async () => {
    const a = new SoloDocs()
    await a.create(A, 'secret')
    await a.remove(A)
    expect(a.get(A)).toBeUndefined()

    const b = new SoloDocs()
    await b.load([A])
    expect(textOf(b, A)).toBe('')
    b.closeAll()
  })

  it('clear deletes docs that are not open', async () => {
    const a = new SoloDocs()
    await a.create(A, 'one')
    await a.create(B, 'two')
    a.closeAll()

    const b = new SoloDocs()
    await b.clear([A, B])

    await b.load([A, B])
    expect(textOf(b, A)).toBe('')
    expect(textOf(b, B)).toBe('')
    b.closeAll()
  })

  it('load closes docs that are no longer wanted but keeps their data', async () => {
    const a = new SoloDocs()
    await a.create(A, 'one')
    await a.create(B, 'two')
    await a.load([B])
    expect(a.get(A)).toBeUndefined()
    expect(textOf(a, B)).toBe('two')

    await a.load([A, B])
    expect(textOf(a, A)).toBe('one')
    a.closeAll()
  })

  it('load and create reject when the database cannot be opened', async () => {
    const a = new SoloDocs()
    broken.on = true
    await expect(a.load([A])).rejects.toThrow('database unavailable')
    await expect(a.create(B, 'x')).rejects.toThrow('database unavailable')
    expect(a.get(A)).toBeUndefined()
    expect(a.get(B)).toBeUndefined()

    // The failed open is forgotten, so a later attempt can succeed.
    broken.on = false
    await a.load([A])
    expect(textOf(a, A)).toBe('')
    a.closeAll()
  })

  it('create rejects when the doc is closed while it is being opened', async () => {
    const a = new SoloDocs()
    const pending = a.create(A, 'lost')
    a.closeAll()
    await expect(pending).rejects.toThrow(/closed/)
    expect(a.get(A)).toBeUndefined()

    const other = a.create(B, 'lost too')
    const otherRejected = expect(other).rejects.toThrow(/closed/)
    await a.load([A])
    await otherRejected
    a.closeAll()

    const b = new SoloDocs()
    await b.load([A, B])
    expect(textOf(b, A)).toBe('')
    expect(textOf(b, B)).toBe('')
    b.closeAll()
  })

  it('notifies subscribers when docs change', async () => {
    const a = new SoloDocs()
    let calls = 0
    const stop = a.subscribe(() => calls++)

    let v = a.getVersion()
    await a.create(A, 'x')
    expect(a.getVersion()).toBeGreaterThan(v)

    v = a.getVersion()
    await a.remove(A)
    expect(a.getVersion()).toBeGreaterThan(v)

    v = a.getVersion()
    await a.load([B])
    expect(a.getVersion()).toBeGreaterThan(v)

    expect(calls).toBeGreaterThanOrEqual(3)
    stop()
    const before = calls
    await a.remove(B)
    expect(calls).toBe(before)
    a.closeAll()
  })
})
