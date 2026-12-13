import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { parseOrigins } from '../src/config'
import { deriveMemberId } from '../src/crypto'
import { deviceLabelFromUserAgent } from '../src/deviceLabel'
import { getClientIp, normalizeIp } from '../src/ip'
import { RateLimiter } from '../src/rateLimit'

function req(remoteAddress: string, xff?: string | string[]): IncomingMessage {
  return {
    socket: { remoteAddress },
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
  } as unknown as IncomingMessage
}

describe('getClientIp', () => {
  it('uses the socket address when no proxy is trusted', () => {
    expect(getClientIp(req('::ffff:127.0.0.1', '1.2.3.4'), 0)).toBe('127.0.0.1')
  })

  it('takes the N-th entry from the right with N trusted hops', () => {
    expect(getClientIp(req('10.0.0.1', '1.1.1.1, 2.2.2.2, 3.3.3.3'), 1)).toBe('3.3.3.3')
    expect(getClientIp(req('10.0.0.1', '1.1.1.1, 2.2.2.2, 3.3.3.3'), 2)).toBe('2.2.2.2')
  })

  it('handles repeated headers', () => {
    expect(getClientIp(req('10.0.0.1', ['1.1.1.1', '2.2.2.2']), 1)).toBe('2.2.2.2')
  })

  it('falls back to the socket address when the header is missing or too short', () => {
    expect(getClientIp(req('10.0.0.1'), 1)).toBe('10.0.0.1')
    expect(getClientIp(req('10.0.0.1', '1.1.1.1'), 2)).toBe('10.0.0.1')
  })
})

describe('normalizeIp', () => {
  it.each([
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['192.0.2.1:5555', '192.0.2.1'],
    ['[2001:db8::1]:443', '2001:db8::1'],
    ['2001:db8::1', '2001:db8::1'],
    ['', 'unknown'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeIp(input)).toBe(expected)
  })
})

describe('deviceLabelFromUserAgent', () => {
  it.each([
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      'Safari on iOS',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0',
      'Firefox on macOS',
    ],
  ])('%s', (ua, expected) => {
    expect(deviceLabelFromUserAgent(ua)).toBe(expected)
  })

  it('handles missing user agents', () => {
    expect(deviceLabelFromUserAgent(undefined)).toBe('Unknown device')
    expect(deviceLabelFromUserAgent('')).toBe('Unknown device')
  })
})

describe('RateLimiter', () => {
  it('allows `limit` hits per window', () => {
    let t = 0
    const rl = new RateLimiter({ limit: 2, windowMs: 1000 }, () => t)
    expect(rl.tryHit('a')).toBe(true)
    expect(rl.tryHit('a')).toBe(true)
    expect(rl.tryHit('a')).toBe(false)
    expect(rl.tryHit('b')).toBe(true)
    t = 1001
    expect(rl.tryHit('a')).toBe(true)
  })
})

describe('deriveMemberId', () => {
  it('is stable, per-room and does not contain the clientId', () => {
    const id = '3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b'
    expect(deriveMemberId('K7Q4MX', id)).toBe(deriveMemberId('K7Q4MX', id))
    expect(deriveMemberId('K7Q4MX', id)).not.toBe(deriveMemberId('AAAAAA', id))
    expect(deriveMemberId('K7Q4MX', id)).toMatch(/^[A-Za-z0-9_-]{16}$/)
  })
})

describe('parseOrigins', () => {
  it('splits, trims and normalises', () => {
    expect(parseOrigins(' https://A.example/ ,http://localhost:5173,, ')).toEqual([
      'https://a.example',
      'http://localhost:5173',
    ])
  })
})
