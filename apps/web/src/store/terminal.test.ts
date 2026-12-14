import { beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_SESSIONS,
  MAX_SPLIT,
  addSession,
  appendLines,
  joinSession,
  moveGroup,
  orderedSessions,
  removeSession,
  setActiveSession,
  setFontSize,
  unsplitSession,
  useTerminal,
  FONT_SIZE,
} from './terminal'

const names = () => orderedSessions().map((s) => s.name)
const layout = () =>
  useTerminal
    .getState()
    .groups.map((g) => g.panes.map((id) => useTerminal.getState().sessions[id]?.name))
const active = () => {
  const s = useTerminal.getState()
  return s.activeId === null ? null : (s.sessions[s.activeId]?.name ?? null)
}

beforeEach(() => {
  useTerminal.setState({ sessions: {}, groups: [], activeId: null, renamingId: null })
})

describe('terminal sessions', () => {
  it('numbers new terminals with the first free number', () => {
    addSession()
    const second = addSession()
    addSession()
    expect(names()).toEqual(['Terminal 1', 'Terminal 2', 'Terminal 3'])
    if (second !== null) removeSession(second)
    addSession()
    expect(names()).toEqual(['Terminal 1', 'Terminal 3', 'Terminal 2'])
  })

  it('opens a new tab at the end and focuses it', () => {
    const a = addSession({ name: 'a' })
    addSession({ name: 'b' })
    if (a !== null) setActiveSession(a)
    addSession({ name: 'c' })
    expect(layout()).toEqual([['a'], ['b'], ['c']])
    expect(active()).toBe('c')
  })

  it('splits next to the active terminal, up to the limit', () => {
    addSession({ name: 'a' })
    addSession({ name: 'b' }, true)
    expect(layout()).toEqual([['a', 'b']])
    for (let i = 2; i < MAX_SPLIT; i++) addSession({}, true)
    expect(useTerminal.getState().groups[0]?.panes).toHaveLength(MAX_SPLIT)
    expect(addSession({}, true)).toBeNull()
  })

  it('caps the number of terminals', () => {
    for (let i = 0; i < MAX_SESSIONS; i++) addSession()
    expect(addSession()).toBeNull()
  })

  it('moves focus to a neighbour when the active terminal closes', () => {
    const a = addSession({ name: 'a' })
    const b = addSession({ name: 'b' }, true)
    addSession({ name: 'c' })
    if (b !== null) setActiveSession(b)
    if (b !== null) removeSession(b)
    expect(active()).toBe('a')
    expect(layout()).toEqual([['a'], ['c']])
    if (a !== null) removeSession(a)
    expect(active()).toBe('c')
    expect(layout()).toEqual([['c']])
  })

  it('unsplits into a tab of its own and joins back', () => {
    addSession({ name: 'a' })
    const b = addSession({ name: 'b' }, true)
    if (b === null) throw new Error('no session')
    unsplitSession(b)
    expect(layout()).toEqual([['a'], ['b']])
    const a = orderedSessions()[0]?.id ?? ''
    expect(joinSession(b, a)).toBe(true)
    expect(layout()).toEqual([['a', 'b']])
    expect(joinSession(b, a)).toBe(false)
  })

  it('reorders tabs', () => {
    addSession({ name: 'a' })
    addSession({ name: 'b' })
    addSession({ name: 'c' })
    moveGroup(2, 0)
    expect(layout()).toEqual([['c'], ['a'], ['b']])
    moveGroup(0, 5)
    expect(layout()).toEqual([['c'], ['a'], ['b']])
  })

  it('marks output in a hidden terminal as unseen until it is shown', () => {
    const a = addSession({ name: 'a' })
    const b = addSession({ name: 'b' })
    if (a === null || b === null) throw new Error('no session')
    appendLines(a, [{ kind: 'text', segs: ['hello'] }])
    expect(useTerminal.getState().sessions[a]?.unseen).toBe(true)
    appendLines(b, [{ kind: 'text', segs: ['here'] }])
    expect(useTerminal.getState().sessions[b]?.unseen).toBe(false)
    setActiveSession(a)
    expect(useTerminal.getState().sessions[a]?.unseen).toBe(false)
  })

  it('keeps the text size in range', () => {
    expect(setFontSize(100)).toBe(FONT_SIZE.max)
    expect(setFontSize(1)).toBe(FONT_SIZE.min)
    expect(setFontSize(14.4)).toBe(14)
  })
})
