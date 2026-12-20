import { describe, expect, it } from 'vitest'
import {
  decryptChunk,
  deriveTransferKey,
  encryptChunk,
  exportPublicKey,
  generateKeyPair,
} from './e2eCrypto'

async function pair(idA: string, idB: string) {
  const a = await generateKeyPair()
  const b = await generateKeyPair()
  const keyA = await deriveTransferKey(a, await exportPublicKey(b.publicKey), idA)
  const keyB = await deriveTransferKey(b, await exportPublicKey(a.publicKey), idB)
  return { keyA, keyB }
}

const data = () => new TextEncoder().encode('hello chunk').buffer

describe('e2eCrypto', () => {
  it("two key pairs derive the same key and decrypt each other's chunks", async () => {
    const { keyA, keyB } = await pair('t1', 't1')
    const sealed = await encryptChunk(keyA, 0, data())
    expect(sealed.byteLength).toBe(data().byteLength + 16)
    expect(new Uint8Array(await decryptChunk(keyB, 0, sealed))).toEqual(new Uint8Array(data()))
    const back = await encryptChunk(keyB, 5, data())
    expect(new Uint8Array(await decryptChunk(keyA, 5, back))).toEqual(new Uint8Array(data()))
  })

  it('exports the public key as base64 of a 65-byte raw point', async () => {
    const k = await generateKeyPair()
    const s = await exportPublicKey(k.publicKey)
    expect(atob(s).length).toBe(65)
  })

  it('decryptChunk rejects a tampered chunk and a wrong counter', async () => {
    const { keyA, keyB } = await pair('t1', 't1')
    const sealed = await encryptChunk(keyA, 3, data())
    const tampered = sealed.slice(0)
    const view = new Uint8Array(tampered)
    view[0] = (view[0] ?? 0) ^ 1
    await expect(decryptChunk(keyB, 3, tampered)).rejects.toThrow()
    await expect(decryptChunk(keyB, 4, sealed)).rejects.toThrow()
    await expect(decryptChunk(keyB, 3, sealed)).resolves.toBeDefined()
  })

  it("keys derived with different transferIds don't match", async () => {
    const { keyA, keyB } = await pair('t1', 't2')
    const sealed = await encryptChunk(keyA, 0, data())
    await expect(decryptChunk(keyB, 0, sealed)).rejects.toThrow()
  })
})
