import { describe, expect, it } from 'vitest'
import { ROOM_CODE_ALPHABET } from './constants'
import {
  extractRoomCode,
  formatRoomCode,
  formatRoomCodeInput,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
} from './roomCode'

describe('generateRoomCode', () => {
  it('produces valid 6-character codes', () => {
    for (let i = 0; i < 1000; i++) {
      const code = generateRoomCode()
      expect(code).toHaveLength(6)
      expect(isValidRoomCode(code)).toBe(true)
    }
  })

  it('maps every byte value onto the alphabet without bias', () => {
    const counts = new Map<string, number>()
    for (let b = 0; b < 256; b += 6) {
      const bytes = [b, b + 1, b + 2, b + 3, b + 4, b + 5].map((x) => x % 256)
      const code = generateRoomCode((buf) => {
        buf.set(bytes)
        return buf
      })
      for (const ch of code) counts.set(ch, (counts.get(ch) ?? 0) + 1)
    }
    const alphabet = new Set<string>()
    for (const ch of ROOM_CODE_ALPHABET) alphabet.add(ch)
    expect(new Set(counts.keys())).toEqual(alphabet)
  })

  it('uses the injected random source', () => {
    const code = generateRoomCode((buf) => {
      buf.set([0, 1, 31, 32, 10, 255])
      return buf
    })
    expect(code).toBe('01Z0AZ')
  })

  it('never contains I, L, O or U', () => {
    for (let i = 0; i < 500; i++) expect(generateRoomCode()).not.toMatch(/[ILOU]/)
  })
})

describe('normalizeRoomCode', () => {
  it.each([
    ['k7q4mx', 'K7Q4MX'],
    ['K7Q-4MX', 'K7Q4MX'],
    [' k7q 4mx ', 'K7Q4MX'],
    ['k7q–4mx', 'K7Q4MX'],
    ['OO1ILL', '001111'],
    ['oil', '011'],
    ['ab\tcd\nef', 'ABCDEF'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeRoomCode(input)).toBe(expected)
  })

  it('keeps characters outside the alphabet so validation can reject them', () => {
    expect(normalizeRoomCode('ABCDU!')).toBe('ABCDU!')
    expect(isValidRoomCode(normalizeRoomCode('ABCDU!'))).toBe(false)
  })
})

describe('isValidRoomCode', () => {
  it('accepts canonical codes only', () => {
    expect(isValidRoomCode('K7Q4MX')).toBe(true)
    expect(isValidRoomCode('000000')).toBe(true)
    expect(isValidRoomCode('k7q4mx')).toBe(false)
    expect(isValidRoomCode('K7Q-4MX')).toBe(false)
    expect(isValidRoomCode('K7Q4M')).toBe(false)
    expect(isValidRoomCode('K7Q4MXX')).toBe(false)
    expect(isValidRoomCode('UUUUUU')).toBe(false)
    expect(isValidRoomCode('OOOOOO')).toBe(false)
  })
})

describe('formatRoomCode', () => {
  it('inserts the dash for display', () => {
    expect(formatRoomCode('K7Q4MX')).toBe('K7Q-4MX')
    expect(formatRoomCode('K7Q')).toBe('K7Q')
    expect(formatRoomCode('K7')).toBe('K7')
  })
})

describe('formatRoomCodeInput', () => {
  it.each([
    ['', ''],
    ['k', 'K'],
    ['k7q', 'K7Q'],
    ['k7q4', 'K7Q-4'],
    ['k7q4mx', 'K7Q-4MX'],
    ['K7Q-4MX', 'K7Q-4MX'],
    ['k7q4mxzz', 'K7Q-4MX'],
    ['k7q-', 'K7Q'],
    ['k u7q', 'K7Q'],
    ['ol!?', '01'],
  ])('%j → %j', (input, expected) => {
    expect(formatRoomCodeInput(input)).toBe(expected)
  })
})

describe('extractRoomCode', () => {
  it.each([
    ['K7Q4MX', 'K7Q4MX'],
    ['k7q-4mx', 'K7Q4MX'],
    ['  K7Q 4MX ', 'K7Q4MX'],
    ['https://codeshare.example/r/K7Q4MX', 'K7Q4MX'],
    ['https://codeshare.example/r/k7q-4mx?x=1#y', 'K7Q4MX'],
    ['codeshare.example/room/K7Q4MX', 'K7Q4MX'],
    ['Join me: https://codeshare.example/r/K7Q4MX thanks', 'K7Q4MX'],
    ['http://localhost:5173/r/K7Q%2D4MX', 'K7Q4MX'],
  ])('%j → %j', (input, expected) => {
    expect(extractRoomCode(input)).toBe(expected)
  })

  it.each(['', '   ', 'K7Q4M', 'hello world', 'https://codeshare.example/', 'https://x/r/UUUUUU'])(
    '%j → null',
    (input) => {
      expect(extractRoomCode(input)).toBeNull()
    },
  )
})
