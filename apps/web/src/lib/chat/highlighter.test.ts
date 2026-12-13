import { describe, expect, it } from 'vitest'
import { highlight, MAX_HIGHLIGHT_CHARS, resolveLanguage } from './highlighter'

describe('resolveLanguage', () => {
  it.each([
    ['ts', 'typescript'],
    ['TypeScript', 'typescript'],
    ['py', 'python'],
    ['sh', 'bash'],
    ['yml', 'yaml'],
    ['c++', 'cpp'],
    ['', null],
    [undefined, null],
    ['brainfuck', null],
  ])('%j → %j', (input, expected) => {
    expect(resolveLanguage(input)).toBe(expected)
  })
})

describe('highlight', () => {
  it('returns tokens carrying light and dark colours as CSS variables', async () => {
    // Shiki gives up on a line after 500 ms. The first run compiles the grammar, which can take
    // that long when every test suite runs at once, so warm it up and check the second run.
    await highlight('const warm = 0', 'ts')
    const lines = await highlight('const x = 1\nlet y = "a"', 'ts')
    expect(lines).not.toBeNull()
    expect(lines).toHaveLength(2)
    const keyword = lines?.[0]?.find((t) => t.content === 'const')
    expect(keyword?.htmlStyle?.['--shiki-light']).toMatch(/^#/)
    expect(keyword?.htmlStyle?.['--shiki-dark']).toMatch(/^#/)
    expect(
      lines
        ?.flat()
        .map((t) => t.content)
        .join(''),
    ).toBe('const x = 1let y = "a"')
  })

  it('returns null for unknown languages and oversized input', async () => {
    expect(await highlight('x', 'nope')).toBeNull()
    expect(await highlight('x'.repeat(MAX_HIGHLIGHT_CHARS + 1), 'ts')).toBeNull()
  })
})
