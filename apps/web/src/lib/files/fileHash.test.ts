import { describe, expect, it } from 'vitest'
import { sha256Hex } from './fileHash'

describe('sha256Hex', () => {
  it('matches a known vector', async () => {
    const data = new TextEncoder().encode('abc').buffer
    expect(await sha256Hex(data)).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('hashes a Blob the same as its bytes', async () => {
    const blob = new Blob(['abc'])
    expect(await sha256Hex(blob)).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})
