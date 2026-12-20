import { describe, expect, it } from 'vitest'
import { MAX_PREVIEW_CHARS, previewBlocker } from './guard'

describe('previewBlocker', () => {
  it('lets ordinary documents through', () => {
    expect(previewBlocker('# Title\n\n> quote\n> > nested\n\n- a\n  - b\n    - c\n')).toBeNull()
    expect(previewBlocker('*'.repeat(80) + '\n\n' + '_'.repeat(80))).toBeNull()
    expect(previewBlocker('        indented code\n'.repeat(50))).toBeNull()
    expect(previewBlocker('')).toBeNull()
  })

  it('refuses nesting deep enough to crash or freeze the parser', () => {
    expect(previewBlocker('>'.repeat(10000) + ' x')).toBe('too-deep')
    expect(previewBlocker('- '.repeat(5000) + 'x')).toBe('too-deep')
    expect(previewBlocker('> - '.repeat(3000) + 'x')).toBe('too-deep')
    const stairs = Array.from({ length: 200 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n')
    expect(previewBlocker(stairs)).toBe('too-deep')
  })

  it('refuses huge emphasis runs', () => {
    expect(previewBlocker('*'.repeat(10000) + 'a' + '*'.repeat(10000))).toBe('too-deep')
  })

  it('refuses documents larger than the preview limit', () => {
    expect(previewBlocker('a'.repeat(MAX_PREVIEW_CHARS + 1))).toBe('too-large')
  })
})
