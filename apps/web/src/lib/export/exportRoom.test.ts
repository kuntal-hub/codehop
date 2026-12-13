import { EXPORT_SCHEMA_VERSION, type RoomExport } from '@codeshare/shared'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { batchBySize, CHAT_BATCH_BYTES } from '../restore'
import { buildZip } from './zip'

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
