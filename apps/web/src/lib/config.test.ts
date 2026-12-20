import { describe, expect, it, vi } from 'vitest'

// config.ts reads the page's address when it loads (the tests run without a DOM).
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost' } })
const { RELAY_URL, parseStunUrls } = await import('./config')

describe('config', () => {
  it('STUN servers: Cloudflare by default, a comma-separated list, or none when empty', () => {
    expect(parseStunUrls(undefined)).toEqual(['stun:stun.cloudflare.com:3478'])
    expect(parseStunUrls('')).toEqual([])
    expect(parseStunUrls('  ')).toEqual([])
    expect(parseStunUrls('stun:a.example:3478, stun:b.example ,')).toEqual([
      'stun:a.example:3478',
      'stun:b.example',
    ])
  })

  it('the relay is a WebSocket on the server', () => {
    expect(RELAY_URL).toBe('ws://localhost:8787/relay')
  })
})
