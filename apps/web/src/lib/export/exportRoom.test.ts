import {
  DEFAULT_ROOM_SETTINGS,
  EXPORT_SCHEMA_VERSION,
  parseRoomExport,
  roomJson,
  roomMarkdown,
  type RoomExport,
} from '@codehop/shared'
import { strFromU8, unzipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import { EMPTY_ROOM, useRoom } from '@/store/room'
import { batchBySize, CHAT_BATCH_BYTES } from '../restore'
import { collectExport } from './exportRoom'
import { buildZip } from './zip'

// Importing the export code reaches the connection, which needs a browser.
vi.mock('../connection', () => ({ control: { send: () => true } }))
vi.mock('../config', () => ({ STUN_URLS: [], RELAY_URL: 'ws://localhost/relay' }))

const data: RoomExport = {
  schemaVersion: EXPORT_SCHEMA_VERSION,
  roomCode: 'K7Q4MX',
  exportedAt: '2026-12-14T10:00:00.000Z',
  settings: { maxParticipants: 10, joinMode: 'auto', exportPolicy: { mode: 'all', allowed: [] } },
  participants: [{ name: 'Ana' }],
  messages: [{ id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2', authorName: 'Ana', text: 'héllo', createdAt: 1 }],
  tabs: [
    { title: 'main.ts', language: 'typescript', content: 'const a = 1\n' },
    { title: 'main.ts', language: 'typescript', content: 'const b = 2\n' },
    { title: 'query', language: 'sql', content: 'select 1;' },
  ],
}

describe('buildZip', () => {
  it('has one file per tab (names kept unique) plus chat.md', async () => {
    const files = unzipSync(await buildZip(data))
    expect(Object.keys(files).sort()).toEqual(['chat.md', 'main-2.ts', 'main.ts', 'query.sql'])
    expect(strFromU8(files['main.ts'] ?? new Uint8Array())).toBe('const a = 1\n')
    expect(strFromU8(files['main-2.ts'] ?? new Uint8Array())).toBe('const b = 2\n')
    expect(strFromU8(files['chat.md'] ?? new Uint8Array())).toContain('héllo')
  })
})

describe('collectExport', () => {
  const file = { name: 'notes.txt', size: 12, type: 'text/plain', sha256: 'ab'.repeat(32) }
  const base = {
    authorId: 'm1',
    authorName: 'Ana',
    createdAt: 1,
    version: 1,
  }

  beforeEach(() => {
    useRoom.setState({
      ...EMPTY_ROOM,
      info: {
        code: 'K7Q4MX',
        createdAt: 0,
        hostMemberId: 'm1',
        settings: DEFAULT_ROOM_SETTINGS,
        you: 'm1',
        viewerRole: 'host',
      },
      members: [],
    })
  })

  it('exports a file message as its text line', () => {
    useChat.setState({
      messages: [
        { ...base, id: '01JF9ZK3Q4M5N6P7R8S9T0V1W1', text: 'hi' },
        { ...base, id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2', text: '', file, fileAvailable: true },
        // Not exported: still being fingerprinted, and removed by Stop sharing.
        {
          ...base,
          id: '01JF9ZK3Q4M5N6P7R8S9T0V1W3',
          text: '',
          file: { ...file, sha256: '' },
          pending: true,
          preparing: true,
        },
        { ...base, id: '01JF9ZK3Q4M5N6P7R8S9T0V1W4', text: '', deleted: true },
      ],
    })

    const exported = collectExport()

    expect(exported?.messages.map((m) => m.text)).toEqual(['hi', '\u{1F4CE} notes.txt (12 B)'])
    // Only the text line: no file metadata, fingerprint or bytes anywhere in the export.
    const json = roomJson(exported as RoomExport)
    expect(json).not.toContain(file.sha256)
    expect(json).not.toContain('"file"')
    expect(json).not.toContain('fileAvailable')
    expect(roomMarkdown(exported as RoomExport)).toContain('\u{1F4CE} notes.txt (12 B)')
  })

  it('imports an exported file message back as a plain text message', () => {
    useChat.setState({
      messages: [{ ...base, id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2', text: '', file }],
    })
    const exported = collectExport() as RoomExport

    const parsed = parseRoomExport(roomJson(exported))

    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.messages).toEqual([
        expect.objectContaining({ text: '\u{1F4CE} notes.txt (12 B)' }),
      ])
      expect(parsed.value.messages[0]).not.toHaveProperty('file')
    }
  })
})

describe('batchBySize', () => {
  it('keeps frames under the size limit and at most 500 items', () => {
    const small = Array.from({ length: 1200 }, (_, i) => ({ i }))
    const counts = batchBySize(small).map((b) => b.length)
    expect(counts).toEqual([500, 500, 200])

    const big = Array.from({ length: 10 }, () => ({ text: 'x'.repeat(100_000) }))
    const batches = batchBySize(big)
    expect(batches.flat()).toHaveLength(10)
    for (const b of batches) {
      expect(new TextEncoder().encode(JSON.stringify(b)).length).toBeLessThanOrEqual(
        CHAT_BATCH_BYTES + 100,
      )
    }
  })
})
