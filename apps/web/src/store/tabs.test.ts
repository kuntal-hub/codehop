import { describe, expect, it } from 'vitest'
import type { TabMeta } from '@codeshare/shared'
import { tabPermissions } from '@/lib/tabs/permissions'
import { neighbourAfterClose, nextUntitled, uniqueTitle, upsertTab } from './tabs'

const OWNER = 'ownerownerowner1'
const HOST = 'hosthosthosthost'
const OTHER = 'otherotherother1'

function tab(id: string, createdAt: number, extra: Partial<TabMeta> = {}): TabMeta {
  return { id, title: id, language: 'typescript', ownerId: OWNER, createdAt, ...extra }
}

describe('tab list helpers', () => {
  it('upserts in creation order', () => {
    const a = tab('a', 1)
    const b = tab('b', 2)
    expect(upsertTab([b], a).map((t) => t.id)).toEqual(['a', 'b'])
    expect(upsertTab([a, b], { ...a, title: 'renamed' })[0]?.title).toBe('renamed')
  })

  it('picks the right neighbour after closing the active tab', () => {
    const tabs = [tab('a', 1), tab('b', 2), tab('c', 3)]
    expect(neighbourAfterClose(tabs, 'b', 'b')).toBe('c')
    expect(neighbourAfterClose(tabs, 'c', 'c')).toBe('b')
    expect(neighbourAfterClose(tabs, 'a', 'c')).toBe('c')
    expect(neighbourAfterClose([tab('a', 1)], 'a', 'a')).toBeNull()
  })

  it('finds free names', () => {
    expect(nextUntitled([])).toBe('Untitled-1')
    expect(nextUntitled([tab('x', 1, { title: 'untitled-1' })])).toBe('Untitled-2')
    expect(uniqueTitle([], 'Ana-snippet', 'py')).toBe('Ana-snippet.py')
    expect(uniqueTitle([tab('x', 1, { title: 'Ana-snippet.py' })], 'Ana-snippet', 'py')).toBe(
      'Ana-snippet-2.py',
    )
  })
})

describe('tab permissions (mirror of the server rules)', () => {
  it('an unlocked tab is editable and renamable by anyone; closable by owner or host', () => {
    const t = tab('a', 1)
    expect(tabPermissions(t, OTHER, HOST)).toMatchObject({
      canEdit: true,
      canRename: true,
      canClose: false,
      canLock: false,
      canUnlock: false,
    })
    expect(tabPermissions(t, OWNER, HOST)).toMatchObject({ canClose: true, canLock: true })
    expect(tabPermissions(t, HOST, HOST)).toMatchObject({ canClose: true, canLock: false })
  })

  it('a locked tab is read-only for everyone but the owner; the host may force-unlock', () => {
    const t = tab('a', 1, { lockedBy: OWNER })
    expect(tabPermissions(t, OTHER, HOST)).toMatchObject({
      canEdit: false,
      canRename: false,
      canUnlock: false,
    })
    expect(tabPermissions(t, OWNER, HOST)).toMatchObject({ canEdit: true, canUnlock: true })
    expect(tabPermissions(t, HOST, HOST)).toMatchObject({
      canEdit: false,
      canRename: true,
      canUnlock: true,
    })
  })
})
