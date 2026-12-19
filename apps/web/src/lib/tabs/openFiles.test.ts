import { LIMITS } from '@codehop/shared'
import { describe, expect, it, vi } from 'vitest'
import { decodeText, fileTitle, openSummary, planOpenFiles, type LocalFileLike } from './openFiles'

const encode = (text: string) => new TextEncoder().encode(text)

function f(name: string, content: string | Uint8Array, size?: number): LocalFileLike {
  const bytes = typeof content === 'string' ? encode(content) : content
  return {
    name,
    size: size ?? bytes.byteLength,
    arrayBuffer: () => Promise.resolve(bytes.slice().buffer),
  }
}

describe('decodeText', () => {
  it('decodes UTF-8, drops a BOM, normalises line endings', () => {
    expect(decodeText(encode('﻿a\r\nb\rc\n'))).toBe('a\nb\nc\n')
    expect(decodeText(new Uint8Array())).toBe('')
    expect(decodeText(encode('héllo ✓'))).toBe('héllo ✓')
  })

  it('refuses binary and non-UTF-8 bytes', () => {
    expect(decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toBeNull()
    // "café" in Windows-1252.
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeNull()
    // A PNG header.
    expect(decodeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
  })
})

describe('fileTitle', () => {
  it('keeps a valid name, numbering clashes case-insensitively', () => {
    expect(fileTitle('app.ts', [])).toBe('app.ts')
    expect(fileTitle('App.ts', ['app.ts'])).toBe('App-2.ts')
    expect(fileTitle('app.ts', ['app.ts', 'APP-2.ts'])).toBe('app-3.ts')
    expect(fileTitle('Makefile', ['makefile'])).toBe('Makefile-2')
  })

  it('replaces characters a title cannot hold and shortens long names, keeping the extension', () => {
    expect(fileTitle('a/b\\c\u0007.py', [])).toBe('a-b-c-.py')
    const long = fileTitle(`${'x'.repeat(100)}.json`, [])
    expect(long).toHaveLength(LIMITS.maxTabTitleLength)
    expect(long.endsWith('.json')).toBe(true)
    const taken = fileTitle(`${'x'.repeat(100)}.json`, [long])
    expect(taken).toHaveLength(LIMITS.maxTabTitleLength)
    expect(taken.endsWith('-2.json')).toBe(true)
    expect(fileTitle('   ', [])).toBe('Untitled')
  })
})

describe('planOpenFiles', () => {
  it('opens text files with language from the extension and numbered duplicate names', async () => {
    const plan = await planOpenFiles(
      [f('main.py', 'print(1)\r\n'), f('main.py', 'x'), f('notes', '')],
      [{ title: 'MAIN.py' }],
    )
    expect(plan.open).toEqual([
      { title: 'main-2.py', language: 'python', content: 'print(1)\n' },
      { title: 'main-3.py', language: 'python', content: 'x' },
      { title: 'notes', language: 'plaintext', content: '' },
    ])
    expect(plan.skipped).toEqual([])
  })

  it('skips folders, files over 1 MB (without reading them), binary files, and files past the tab limit', async () => {
    const huge = { name: 'big.log', size: LIMITS.maxTabBytes + 1, arrayBuffer: vi.fn() }
    const folder = { name: 'src', size: 0, folder: true, arrayBuffer: vi.fn() }
    const nine = Array.from({ length: 9 }, (_, i) => ({ title: `t${String(i)}` }))
    const plan = await planOpenFiles(
      [folder, huge, f('logo.png', new Uint8Array([0x89, 0, 1])), f('a.ts', 'a'), f('b.ts', 'b')],
      nine,
    )
    expect(huge.arrayBuffer).not.toHaveBeenCalled()
    expect(folder.arrayBuffer).not.toHaveBeenCalled()
    expect(plan.open.map((t) => t.title)).toEqual(['a.ts'])
    expect(plan.skipped).toEqual([
      { name: 'src', reason: 'folder' },
      { name: 'big.log', reason: 'too-large' },
      { name: 'logo.png', reason: 'not-text' },
      { name: 'b.ts', reason: 'no-room' },
    ])
  })

  it('accepts a file of exactly 1 MB', async () => {
    const plan = await planOpenFiles([f('edge.txt', 'a'.repeat(LIMITS.maxTabBytes))], [])
    expect(plan.open).toHaveLength(1)
  })
})

describe('openSummary', () => {
  const t = { title: 'a', language: 'plaintext' as const, content: '' }

  it('counts what opened', () => {
    expect(openSummary({ open: [t], skipped: [] })).toEqual({ ok: true, message: 'Opened 1 file' })
  })

  it('lists what was skipped', () => {
    expect(
      openSummary({
        open: [t, t, t],
        skipped: [
          { name: 'big.log', reason: 'too-large' },
          { name: 'logo.png', reason: 'not-text' },
        ],
      }),
    ).toEqual({
      ok: true,
      message: 'Opened 3 files',
      description: 'Skipped 2: big.log (larger than 1 MB), logo.png (not a text file)',
    })
  })

  it('reports when nothing opened', () => {
    expect(
      openSummary({
        open: [],
        skipped: [
          { name: 'b.ts', reason: 'no-room' },
          { name: 'src', reason: 'folder' },
        ],
      }),
    ).toEqual({
      ok: false,
      message: 'No files opened',
      description: 'Skipped 2: b.ts (the room already has 10 tabs), src (a folder)',
    })
  })
})
