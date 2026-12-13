import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** 32 random bytes, base64url (43 chars). Used for session tokens and host secrets. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex')
  const bb = Buffer.from(b, 'hex')
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/**
 * Public member id for a client in a room. Deterministic (so it survives reconnects and server
 * restarts) but one-way, so other members never learn the private clientId.
 */
export function deriveMemberId(roomCode: string, clientId: string): string {
  return createHash('sha256')
    .update(`member:${roomCode}:${clientId}`)
    .digest('base64url')
    .slice(0, 16)
}
