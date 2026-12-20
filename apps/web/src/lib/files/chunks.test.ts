import { describe, expect, it } from 'vitest'
import { decodeHeader, encodeHeader, Reassembler, sliceChunks } from './chunks'

const sha = 'a'.repeat(64)

function bytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = (i * 31 + 7) & 0xff
  return out
}

describe('sliceChunks + Reassembler', () => {
  it('round-trips 100 001 bytes in 7 chunks', async () => {
    const input = bytes(100_001)
    const r = new Reassembler(input.length)
    let count = 0
    for await (const chunk of sliceChunks(new Blob([input]))) {
      expect(chunk.byteLength).toBeLessThanOrEqual(16_384)
      r.push(chunk)
      count++
    }
    expect(count).toBe(7)
    expect(r.received).toBe(100_001)
    expect(r.complete).toBe(true)
    expect(new Uint8Array(await r.blob().arrayBuffer())).toEqual(input)
  })

  it('is not complete until every byte has arrived', () => {
    const r = new Reassembler(10)
    r.push(new ArrayBuffer(4))
    expect(r.complete).toBe(false)
    expect(r.received).toBe(4)
  })

  it('throws when more than the expected size arrives', () => {
    const r = new Reassembler(10)
    r.push(new ArrayBuffer(8))
    expect(() => r.push(new ArrayBuffer(3))).toThrow()
    expect(r.received).toBe(8)
  })
})

describe('header', () => {
  it('round-trips', () => {
    const h = { messageId: 'm1', size: 42, sha256: sha }
    expect(decodeHeader(encodeHeader(h))).toEqual(h)
  })

  it('rejects malformed headers', () => {
    expect(decodeHeader('not json')).toBeNull()
    expect(decodeHeader('{"messageId":"m","size":-1,"sha256":"' + sha + '"}')).toBeNull()
    expect(decodeHeader('{"messageId":"m","size":1,"sha256":"XYZ"}')).toBeNull()
    expect(decodeHeader('{"messageId":"m","size":1.5,"sha256":"' + sha + '"}')).toBeNull()
    expect(decodeHeader('null')).toBeNull()
  })
})
