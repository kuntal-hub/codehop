import { describe, expect, it } from 'vitest'
import type { TabMeta } from '@codeshare/shared'
import { selectionMessage } from './selectionMessage'

const tab: TabMeta = {
  id: '01JF8ZK3Q4M5N6P7R8S9T0V1W2',
  title: 'main.py',
  language: 'python',
  ownerId: 'abcdefghijklmnop',
  createdAt: 1,
}

describe('selectionMessage', () => {
  it('fences the code with the tab language', () => {
    expect(selectionMessage('print(1)\n', tab)).toBe('```python\nprint(1)\n```')
  })

  it('uses a longer fence when the code contains backticks', () => {
    expect(selectionMessage('a ```b``` c', tab)).toBe('````python\na ```b``` c\n````')
  })

  it('omits the language for plain text', () => {
    expect(selectionMessage('hi', { ...tab, language: 'plaintext' })).toBe('```\nhi\n```')
  })
})
