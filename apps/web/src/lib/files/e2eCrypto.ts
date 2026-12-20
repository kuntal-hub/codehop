/*
 * End-to-end encryption for relayed transfers: the two tabs agree on a key with ECDH (P-256),
 * so the relay on Codehop's server only ever sees ciphertext.
 */

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const
const TAG_BYTES = 16

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function generateKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDH, false, ['deriveBits'])
}

/** The public half as base64 of the raw (uncompressed) point. */
export async function exportPublicKey(k: CryptoKey): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', k)))
}

/** AES-GCM key shared by both tabs; the salt ties it to one transfer. */
export async function deriveTransferKey(
  own: CryptoKeyPair,
  peerPublicKey: string,
  transferId: string,
): Promise<CryptoKey> {
  const peer = await crypto.subtle.importKey('raw', fromBase64(peerPublicKey), ECDH, false, [])
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, own.privateKey, 256)
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(transferId),
      info: new TextEncoder().encode('codehop file transfer'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** 96-bit nonce: 4 zero bytes then the chunk counter, big-endian. */
function nonce(counter: number): Uint8Array<ArrayBuffer> {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('Bad chunk counter.')
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4, BigInt(counter))
  return iv
}

export function encryptChunk(
  key: CryptoKey,
  counter: number,
  data: ArrayBuffer,
): Promise<ArrayBuffer> {
  return crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(counter) }, key, data)
}

/** Rejects if the chunk was altered or arrives under the wrong counter. */
export function decryptChunk(
  key: CryptoKey,
  counter: number,
  data: ArrayBuffer,
): Promise<ArrayBuffer> {
  if (data.byteLength < TAG_BYTES) return Promise.reject(new Error('Chunk too short.'))
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(counter) }, key, data)
}
