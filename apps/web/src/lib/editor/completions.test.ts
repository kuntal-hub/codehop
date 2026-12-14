import { describe, expect, it } from 'vitest'
import { codemirrorSnippetBody, DEFAULT_WORD_PATTERN, LANGUAGE_COMPLETIONS } from './completionData'
import { documentWords, MAX_DOCUMENT_WORDS } from './documentWords'

describe('documentWords', () => {
  const none = new Set<string>()

  it('returns distinct identifiers of three or more characters', () => {
    const text = 'total = total + price * qty\nfor i in items: print(i)'
    expect(documentWords(text, DEFAULT_WORD_PATTERN, '', none)).toEqual([
      'total',
      'price',
      'qty',
      'for',
      'items',
      'print',
    ])
  })

  it('leaves out the word being typed unless it also appears elsewhere', () => {
    expect(documentWords('userName = 1\nuse', DEFAULT_WORD_PATTERN, 'use', none)).toEqual([
      'userName',
    ])
    expect(documentWords('use use', DEFAULT_WORD_PATTERN, 'use', none)).toEqual(['use'])
  })

  it('skips words already offered as keywords', () => {
    expect(documentWords('while running', DEFAULT_WORD_PATTERN, '', new Set(['while']))).toEqual([
      'running',
    ])
  })

  it('keeps the language pattern (PHP variables start with $)', () => {
    const php = LANGUAGE_COMPLETIONS.php?.wordPattern ?? DEFAULT_WORD_PATTERN
    expect(documentWords('$user = getUser();', php, '', none)).toEqual(['$user', 'getUser'])
  })

  it('caps the number of words', () => {
    const text = Array.from({ length: MAX_DOCUMENT_WORDS + 50 }, (_, i) => `w${String(i)}x`).join(
      ' ',
    )
    expect(documentWords(text, DEFAULT_WORD_PATTERN, '', none)).toHaveLength(MAX_DOCUMENT_WORDS)
  })
})

describe('snippet bodies', () => {
  const snippets = Object.entries(LANGUAGE_COMPLETIONS).flatMap(([language, data]) =>
    data.snippets.map((s) => ({ language, ...s })),
  )

  it.each(snippets)('$language $label uses only ${n:…} fields and escaped dollars', ({ body }) => {
    const withoutEscapes = body.replace(/\\\$/g, '')
    // Every remaining `$` opens a numbered field: `$name` would be a Monaco variable.
    expect(withoutEscapes).not.toMatch(/\$(?!\{\d+(?::[^}]*)?\})/)
    // `#{` is a field in CodeMirror.
    expect(body).not.toContain('#{')
  })

  it('unescapes dollars for CodeMirror', () => {
    expect(codemirrorSnippetBody('foreach (\\$${1:items} as \\$${2:item})')).toBe(
      'foreach ($${1:items} as $${2:item})',
    )
  })
})
