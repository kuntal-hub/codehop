import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, ROOM_CODE_REGEX } from './constants'

type RandomFill = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>

const defaultFill: RandomFill = (bytes) => globalThis.crypto.getRandomValues(bytes)

const NOT_IN_ALPHABET = /[^0-9A-HJKMNP-TV-Z]/g

/**
 * Generates a random 6-character Crockford Base32 room code using a cryptographic RNG.
 * The alphabet has 32 symbols, so `byte & 31` is unbiased.
 */
export function generateRoomCode(fill: RandomFill = defaultFill): string {
  const bytes = fill(new Uint8Array(ROOM_CODE_LENGTH))
  let code = ''
  for (const byte of bytes) code += ROOM_CODE_ALPHABET.charAt(byte & 31)
  return code
}

/**
 * Normalises user input towards a canonical room code: uppercase, strip whitespace and dashes,
 * and map the commonly confused letters O→0, I→1, L→1. Other characters are kept as-is so that
 * `isValidRoomCode` can reject them.
 */
export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s\-‐‑‒–—_]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_REGEX.test(code)
}

/** `K7Q4MX` → `K7Q-4MX`. Shorter inputs are returned without a trailing dash. */
export function formatRoomCode(code: string): string {
  return code.length > 3 ? `${code.slice(0, 3)}-${code.slice(3)}` : code
}

/**
 * Formats a code input while the user types: normalises, drops characters outside the alphabet,
 * caps at 6 characters and inserts the dash once a 4th character is present (so backspacing over
 * the dash works naturally).
 */
export function formatRoomCodeInput(raw: string): string {
  const cleaned = normalizeRoomCode(raw).replace(NOT_IN_ALPHABET, '').slice(0, ROOM_CODE_LENGTH)
  return formatRoomCode(cleaned)
}

const LINK_PATH = /\/(?:r|room)\/([^/?#\s]+)/i

/**
 * Pulls a valid room code out of whatever the user typed or pasted: a bare code (`k7q-4mx`),
 * or a link such as `https://example.com/r/K7Q4MX`. Returns `null` if no valid code is found.
 */
export function extractRoomCode(input: string): string | null {
  const trimmed = input.trim()
  if (trimmed === '') return null
  const fromLink = LINK_PATH.exec(trimmed)?.[1]
  const candidate = normalizeRoomCode(fromLink !== undefined ? safeDecode(fromLink) : trimmed)
  return isValidRoomCode(candidate) ? candidate : null
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
