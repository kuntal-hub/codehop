import { describe, expect, it } from 'vitest'
import { collabDocName, parseCollabDocName } from './collab'
import {
  TAB_LANGUAGES,
  fileNameForTab,
  retitleForLanguage,
  tabLanguageFromFileName,
  tabLanguageFromHint,
} from './languages'
import { clientMessageSchema, collabStatelessSchema, serverMessageSchema } from './protocol'

const ID = '01JF8ZK3Q4M5N6P7R8S9T0V1W2'

describe('tab languages', () => {
  it('maps fence hints and extensions to tab languages', () => {
    expect(tabLanguageFromHint('ts')).toBe('typescript')
    expect(tabLanguageFromHint('TSX')).toBe('typescript')
    expect(tabLanguageFromHint('bash')).toBe('shell')
    expect(tabLanguageFromHint('Python')).toBe('python')
    expect(tabLanguageFromHint('c++')).toBe('cpp')
    expect(tabLanguageFromHint('cobol')).toBeUndefined()
    expect(tabLanguageFromHint('')).toBeUndefined()
    expect(tabLanguageFromHint('constructor')).toBeUndefined()
  })

  it('infers a language from a file name', () => {
    expect(tabLanguageFromFileName('main.py')).toBe('python')
    expect(tabLanguageFromFileName('App.test.tsx')).toBe('typescript')
    expect(tabLanguageFromFileName('notes')).toBeUndefined()
    expect(tabLanguageFromFileName('.env')).toBeUndefined()
    expect(tabLanguageFromFileName('trailing.')).toBeUndefined()
  })

  it('builds safe download names with the right extension', () => {
    expect(fileNameForTab('main.ts', 'typescript')).toBe('main.ts')
    expect(fileNameForTab('App.tsx', 'typescript')).toBe('App.tsx')
    expect(fileNameForTab('query', 'sql')).toBe('query.sql')
    expect(fileNameForTab('notes.txt', 'python')).toBe('notes.txt.py')
    expect(fileNameForTab('a/b\\c:d', 'go')).toBe('a_b_c_d.go')
    expect(fileNameForTab('...', 'json')).toBe('untitled.json')
    expect(fileNameForTab('  ', 'markdown')).toBe('untitled.md')
  })

  it('renames a tab to match a newly picked language', () => {
    expect(retitleForLanguage('index.js', 'typescript')).toBe('index.ts')
    expect(retitleForLanguage('main.py', 'plaintext')).toBe('main.txt')
    expect(retitleForLanguage('Untitled-1', 'python')).toBe('Untitled-1.py')
    expect(retitleForLanguage('README.MD', 'html')).toBe('README.html')
    expect(retitleForLanguage('App.test.tsx', 'javascript')).toBe('App.test.jsx')
    expect(retitleForLanguage('App.jsx', 'typescript')).toBe('App.tsx')
    expect(retitleForLanguage('App.jsx', 'python')).toBe('App.py')
    expect(retitleForLanguage('my.config', 'yaml')).toBe('my.config.yaml')
    expect(retitleForLanguage('.env', 'shell')).toBe('.env.sh')
    expect(retitleForLanguage('trailing.', 'go')).toBe('trailing.go')
    expect(retitleForLanguage('.py', 'go')).toBe('.py.go')
    // Already the right extension, even a non-default one: unchanged.
    expect(retitleForLanguage('App.tsx', 'typescript')).toBe('App.tsx')
    expect(retitleForLanguage('ci.yml', 'yaml')).toBe('ci.yml')
    // Stays within the title limit.
    expect(retitleForLanguage('abcdefghij', 'swift', 10)).toBe('abcd.swift')
  })

  it('has an extension for every language', () => {
    for (const { ext } of Object.values(TAB_LANGUAGES)) expect(ext).toMatch(/^[a-z]+$/)
  })
})

describe('collab document names', () => {
  it('round-trips room code and tab id', () => {
    expect(parseCollabDocName(collabDocName('K7Q4MX', ID))).toEqual({
      roomCode: 'K7Q4MX',
      tabId: ID,
    })
  })

  it('rejects malformed names', () => {
    for (const bad of ['K7Q4MX', `k7q4mx:${ID}`, `K7Q4MX:${ID}:x`, 'K7Q4MX:short', `:${ID}`]) {
      expect(parseCollabDocName(bad)).toBeNull()
    }
  })
})

describe('tab messages', () => {
  it('accepts valid tab requests', () => {
    for (const msg of [
      { type: 'tab:create', id: ID, title: 'main.ts', language: 'typescript' },
      { type: 'tab:create', id: ID, title: 'x', language: 'python', content: 'print(1)' },
      { type: 'tab:update-meta', id: ID, title: 'renamed' },
      { type: 'tab:update-meta', id: ID, language: 'go' },
      { type: 'tab:close', id: ID },
      { type: 'tab:lock', id: ID },
      { type: 'tab:unlock', id: ID },
      { type: 'tab:lock-all' },
      { type: 'tab:unlock-all' },
    ]) {
      expect(clientMessageSchema.safeParse(msg).success).toBe(true)
    }
  })

  it('rejects bad titles, languages and oversized starting content', () => {
    for (const msg of [
      { type: 'tab:create', id: ID, title: '   ', language: 'typescript' },
      { type: 'tab:create', id: ID, title: 'a'.repeat(81), language: 'typescript' },
      { type: 'tab:create', id: ID, title: 'bad\u0007', language: 'typescript' },
      { type: 'tab:create', id: ID, title: 'x', language: 'cobol' },
      { type: 'tab:create', id: 'nope', title: 'x', language: 'go' },
      {
        type: 'tab:create',
        id: ID,
        title: 'x',
        language: 'go',
        content: 'a'.repeat(100 * 1024 + 1),
      },
    ]) {
      expect(clientMessageSchema.safeParse(msg).success).toBe(false)
    }
  })

  it('parses tab events and collab notices', () => {
    const tab = {
      id: ID,
      title: 'main.ts',
      language: 'typescript',
      ownerId: 'abcdefghijklmnop',
      lockedBy: 'abcdefghijklmnop',
      createdAt: 1,
    }
    expect(serverMessageSchema.safeParse({ type: 'tab:created', tab }).success).toBe(true)
    expect(serverMessageSchema.safeParse({ type: 'tab:updated', tab }).success).toBe(true)
    expect(serverMessageSchema.safeParse({ type: 'tab:closed', id: ID }).success).toBe(true)
    expect(collabStatelessSchema.safeParse({ event: 'rejected', reason: 'locked' }).success).toBe(
      true,
    )
    expect(collabStatelessSchema.safeParse({ event: 'rejected', reason: 'other' }).success).toBe(
      false,
    )
  })
})
