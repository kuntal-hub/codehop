import { TAB_LANGUAGE_IDS } from '@codeshare/shared'
import { describe, expect, it } from 'vitest'
import { FILE_ICONS, fileIconName } from './fileIcons'

describe('file icons', () => {
  it('gives every language its own icon', () => {
    const icons = TAB_LANGUAGE_IDS.map((id) => fileIconName('untitled', id))
    expect(new Set(icons).size).toBe(TAB_LANGUAGE_IDS.length)
    for (const icon of icons) expect(FILE_ICONS[icon]).toBeTruthy()
  })

  it('follows the language for ordinary names', () => {
    expect(fileIconName('index.js', 'javascript')).toBe('javascript')
    expect(fileIconName('main.py', 'python')).toBe('python')
    expect(fileIconName('query.sql', 'sql')).toBe('database')
    expect(fileIconName('run.sh', 'shell')).toBe('console')
    expect(fileIconName('Untitled-1', 'plaintext')).toBe('file')
  })

  it('knows special names and extensions, like Material Icon Theme', () => {
    expect(fileIconName('package.json', 'json')).toBe('nodejs')
    expect(fileIconName('tsconfig.app.json', 'json')).toBe('tsconfig')
    expect(fileIconName('README.md', 'markdown')).toBe('readme')
    expect(fileIconName('Dockerfile', 'plaintext')).toBe('docker')
    expect(fileIconName('.env.local', 'plaintext')).toBe('tune')
    expect(fileIconName('vite.config.ts', 'typescript')).toBe('vite')
    expect(fileIconName('App.tsx', 'typescript')).toBe('react_ts')
    expect(fileIconName('App.jsx', 'javascript')).toBe('react')
    expect(fileIconName('App.test.tsx', 'typescript')).toBe('test-ts')
    expect(fileIconName('util.spec.js', 'javascript')).toBe('test-js')
    expect(fileIconName('global.d.ts', 'typescript')).toBe('typescript-def')
    expect(fileIconName('stdio.h', 'c')).toBe('h')
    expect(fileIconName('notes.txt', 'plaintext')).toBe('document')
    expect(fileIconName('  PACKAGE.JSON ', 'json')).toBe('nodejs')
  })
})
