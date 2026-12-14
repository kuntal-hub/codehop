import { describe, expect, it } from 'vitest'
import { messageExcerpt } from './text'

describe('messageExcerpt', () => {
  it('keeps plain text on one line', () => {
    expect(messageExcerpt('hello\n  there   you')).toBe('hello there you')
  })

  it('drops Markdown marks', () => {
    expect(messageExcerpt('**bold** and `code` and [a link](https://x.y)')).toBe(
      'bold and code and a link',
    )
    expect(messageExcerpt('# Title')).toBe('Title')
    expect(messageExcerpt('> quoted')).toBe('quoted')
  })

  it('shows the prose before a code block, or the first line of code', () => {
    expect(messageExcerpt('try this:\n```ts\nconst a = 1\n```')).toBe('try this:')
    expect(messageExcerpt('```ts\n\n  const a = 1\nconst b = 2\n```')).toBe('const a = 1')
    expect(messageExcerpt('```\n```')).toBe('Code')
  })

  it('shortens long text with an ellipsis, keeping emoji whole', () => {
    const out = messageExcerpt('😀'.repeat(50), 10)
    expect(Array.from(out)).toHaveLength(10)
    expect(out.endsWith('…')).toBe(true)
  })
})
