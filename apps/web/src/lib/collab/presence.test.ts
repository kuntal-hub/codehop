import { describe, expect, it } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { cssString, mirrorCursorFields, readPresenceUser } from './presence'

describe('readPresenceUser', () => {
  it('accepts a well-formed user', () => {
    expect(
      readPresenceUser({
        user: { name: 'Ana', memberId: 'm', color: '#4f8fe6', colorLight: '#4f8fe633' },
      }),
    ).toEqual({ name: 'Ana', memberId: 'm', color: '#4f8fe6', colorLight: '#4f8fe633' })
  })

  it('rejects colours that could inject CSS', () => {
    for (const color of ['red', 'red;background:url(//x)', '#fff', '#12345g', 1]) {
      expect(readPresenceUser({ user: { name: 'A', memberId: 'm', color } })).toBeNull()
    }
  })

  it('falls back to a derived light colour and strips control characters', () => {
    const user = readPresenceUser({
      user: { name: 'A\u0000b\nc', memberId: 'm', color: '#4f8fe6', colorLight: 'x;y' },
    })
    expect(user).toMatchObject({ name: 'Abc', colorLight: '#4f8fe633' })
  })

  it('ignores missing users', () => {
    expect(readPresenceUser(null)).toBeNull()
    expect(readPresenceUser({})).toBeNull()
    expect(readPresenceUser({ user: 'Ana' })).toBeNull()
  })
})

describe('cssString', () => {
  it('quotes and escapes', () => {
    expect(cssString('a"b\\c')).toBe('"a\\"b\\\\c"')
    expect(cssString('x\ny')).toBe('"x y"')
  })
})

describe('mirrorCursorFields', () => {
  it('copies y-monaco selections to y-codemirror cursors and back', () => {
    const awareness = new Awareness(new Y.Doc())
    const stop = mirrorCursorFields(awareness)
    const range = {
      anchor: { item: { client: 1, clock: 2 } },
      head: { item: { client: 1, clock: 3 } },
    }

    awareness.setLocalStateField('selection', range)
    expect(awareness.getLocalState()?.cursor).toEqual(range)

    const other = {
      anchor: { item: { client: 1, clock: 5 } },
      head: { item: { client: 1, clock: 5 } },
    }
    awareness.setLocalStateField('cursor', other)
    expect(awareness.getLocalState()?.selection).toEqual(other)

    awareness.setLocalStateField('selection', null)
    expect(awareness.getLocalState()?.cursor).toBeNull()

    stop()
    awareness.setLocalStateField('selection', range)
    expect(awareness.getLocalState()?.cursor).toBeNull()
    awareness.destroy()
  })
})
