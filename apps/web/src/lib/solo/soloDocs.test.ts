import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { SoloDocs } from './soloDocs'

const A = '01HZX0000000000000000000AA'
const B = '01HZX0000000000000000000BB'

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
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
