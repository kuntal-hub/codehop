import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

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

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A ULID (time-sortable id) for messages the server creates itself. */
export function ulid(now: number = Date.now()): string {
  let time = ''
  let t = now
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD.charAt(t % 32) + time
    t = Math.floor(t / 32)
  }
  let rand = ''
  // 256 is a multiple of 32, so `b % 32` is uniform.
  for (const b of randomBytes(16)) rand += CROCKFORD.charAt(b % 32)
  return time + rand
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

/**
 * Public, cross-room id for a client: a one-way hash of the private clientId, shaped as a UUID
 * (version 8, "custom"). Only the owner of the clientId can present it, and it reveals nothing
 * about the clientId. No key is involved, so it never changes.
 */
export function derivePublicId(clientId: string): string {
  const b = createHash('sha256').update(`public:${clientId}`).digest().subarray(0, 16)
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x80
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/**
 * The host secret for `memberId` as host of `code` at `epoch`: `<epoch>.<HMAC>`. Stateless, so the
 * server can check it after a restart with nothing but its key (§9).
 */
export function hostSecretFor(key: string, code: string, memberId: string, epoch: number): string {
  const mac = createHmac('sha256', key).update(`host:${code}:${memberId}:${String(epoch)}`)
  return `${String(epoch)}.${mac.digest('base64url')}`
}

/** The epoch a host secret proves for `memberId` in `code`, or null if it isn't genuine. */
export function verifyHostSecret(
  key: string,
  code: string,
  memberId: string,
  secret: string,
): number | null {
  const match = /^(\d{1,9})\.([A-Za-z0-9_-]{43})$/.exec(secret)
  if (!match) return null
  const epoch = Number(match[1])
  const expected = Buffer.from(hostSecretFor(key, code, memberId, epoch))
  const given = Buffer.from(secret)
  return expected.length === given.length && timingSafeEqual(expected, given) ? epoch : null
}
