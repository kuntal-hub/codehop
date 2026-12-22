import { describe, expect, it } from 'vitest'
import {
  chatFileSchema,
  fileMessageText,
  fileQuoteText,
  fileSignalSchema,
  formatBytes,
  formatDuration,
  sanitizeFileName,
} from './files'

const file = {
  name: 'report.pdf',
  size: 2_516_582,
  type: 'application/pdf',
  sha256: 'a'.repeat(64),
}

describe('voice messages', () => {
  const voice = { ...file, voice: { durationMs: 72_400, peaks: '09af' } }

  it('say how long they are instead of their file name', () => {
    expect(fileMessageText(voice)).toBe('\u{1F3A4} Voice message (1:12)')
    expect(fileQuoteText(voice)).toBe('\u{1F3A4} Voice message (1:12)')
  })

  it('are checked: length, and a waveform of hex digits', () => {
    expect(chatFileSchema.parse(voice)).toEqual(voice)
    const bad = [
      { durationMs: -1, peaks: '' },
      { durationMs: 11 * 60_000, peaks: '' },
      { durationMs: 1, peaks: 'xyz' },
      { durationMs: 1, peaks: 'a'.repeat(41) },
    ]
    for (const v of bad) expect(chatFileSchema.safeParse({ ...file, voice: v }).success).toBe(false)
  })
})

it('formatDuration', () => {
  expect([0, 499, 7000, 59_600, 600_000].map(formatDuration)).toEqual([
    '0:00',
    '0:00',
    '0:07',
    '1:00',
    '10:00',
  ])
})

describe('sanitizeFileName', () => {
  it('strips folders and control characters', () => {
    expect(sanitizeFileName('C:\\Users\\a\\re\u0007port.pdf')).toBe('report.pdf')
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd')
  })

  it('strips invisible and bidirectional format characters', () => {
    // A right-to-left override makes "invoice\u202Efdp.exe" display as "invoiceexe.pdf".
    expect(sanitizeFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe')
    for (const ch of [
      '\u200B',
      '\u200C',
      '\u200D',
      '\u200E',
      '\u200F',
      '\u202A',
      '\u202B',
      '\u202C',
      '\u202D',
      '\u202E',
      '\u2066',
      '\u2067',
      '\u2068',
      '\u2069',
      '\uFEFF',
    ]) {
      expect(sanitizeFileName(`a${ch}b.txt`)).toBe('ab.txt')
    }
    expect(sanitizeFileName('\u202E\u200B')).toBe('file')
    // Ordinary non-ASCII names are untouched.
    expect(sanitizeFileName('résumé 日本語 \u{1F600}.pdf')).toBe('résumé 日本語 \u{1F600}.pdf')
  })

  it('keeps the extension when cutting to 255', () => {
    const out = sanitizeFileName('a'.repeat(400) + '.tar.gz')
    expect(out.length).toBe(255)
    expect(out.endsWith('.gz')).toBe(true)
  })

  it('never returns empty', () => {
    expect(sanitizeFileName('\u0001/')).toBe('file')
    expect(sanitizeFileName('..')).toBe('file')
  })

  it('does not split a surrogate pair when cutting', () => {
    const out = sanitizeFileName('\u{1F600}'.repeat(200) + '.txt')
    expect(out.length).toBeLessThanOrEqual(255)
    expect(out.endsWith('.txt')).toBe(true)
    expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })

  it('is idempotent', () => {
    for (const n of ['a'.repeat(300), ' x ', 'a b.txt', 'a'.repeat(254) + ' b']) {
      const once = sanitizeFileName(n)
      expect(sanitizeFileName(once)).toBe(once)
    }
  })
})

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(1)).toBe('1 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2_516_582)).toBe('2.4 MB')
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 * 1024 - 1)).toBe('1 MB')
  })
})

describe('file text', () => {
  it('fileMessageText', () => {
    expect(fileMessageText(file)).toBe('\u{1F4CE} report.pdf (2.4 MB)')
  })
  it('fileQuoteText', () => {
    expect(fileQuoteText(file)).toBe('\u{1F4CE} report.pdf')
  })
})

describe('chatFileSchema', () => {
  const ok = { name: 'a.txt', size: 1, type: '', sha256: 'a'.repeat(64) }
  it('refuses 0 bytes, > 25 MB and bad hashes', () => {
    expect(chatFileSchema.safeParse(ok).success).toBe(true)
    expect(chatFileSchema.safeParse({ ...ok, size: 0 }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, size: 25 * 1024 * 1024 + 1 }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, sha256: 'A'.repeat(64) }).success).toBe(false)
  })
  it('refuses names that are not sanitized and long types', () => {
    expect(chatFileSchema.safeParse({ ...ok, name: '../a.txt' }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, name: '' }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, name: 'invoice\u202Efdp.exe' }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, name: 'a\u200Bb.txt' }).success).toBe(false)
    expect(chatFileSchema.safeParse({ ...ok, type: 'x'.repeat(101) }).success).toBe(false)
  })
})

describe('fileSignalSchema', () => {
  it('accepts each kind', () => {
    for (const s of [
      { kind: 'offer', sdp: 'v=0' },
      { kind: 'answer', sdp: 'v=0' },
      { kind: 'ice', candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
      { kind: 'ice', candidate: 'candidate:1', sdpMid: null, sdpMLineIndex: null },
      { kind: 'end-of-candidates' },
      { kind: 'key', publicKey: 'A'.repeat(88) },
    ]) {
      expect(fileSignalSchema.safeParse(s).success).toBe(true)
    }
  })
  it('refuses oversized or malformed signals', () => {
    expect(
      fileSignalSchema.safeParse({ kind: 'offer', sdp: 'x'.repeat(16 * 1024 + 1) }).success,
    ).toBe(false)
    expect(
      fileSignalSchema.safeParse({
        kind: 'ice',
        candidate: 'x'.repeat(4097),
        sdpMid: null,
        sdpMLineIndex: null,
      }).success,
    ).toBe(false)
    expect(fileSignalSchema.safeParse({ kind: 'key', publicKey: 'A'.repeat(257) }).success).toBe(
      false,
    )
    expect(fileSignalSchema.safeParse({ kind: 'key', publicKey: 'not base64!' }).success).toBe(
      false,
    )
    expect(fileSignalSchema.safeParse({ kind: 'bogus' }).success).toBe(false)
  })
})
