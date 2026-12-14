import { describe, expect, it } from 'vitest'
import { installPlatform } from './install'

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  winEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
}

describe('installPlatform', () => {
  it('sends every iOS browser to Add to Home Screen, iPad included', () => {
    expect(installPlatform(UA.iphone, 5)).toBe('ios')
    expect(installPlatform(UA.iphoneChrome, 5)).toBe('ios')
    // iPadOS asks for desktop sites with a Mac user agent.
    expect(installPlatform(UA.macSafari, 5)).toBe('ios')
  })

  it('tells Safari on a Mac apart from Chrome on a Mac', () => {
    expect(installPlatform(UA.macSafari, 0)).toBe('mac-safari')
    expect(installPlatform(UA.macChrome, 0)).toBe('other')
  })

  it('knows desktop Firefox cannot install, unlike Firefox on Android', () => {
    expect(installPlatform(UA.winFirefox, 0)).toBe('firefox-desktop')
    expect(installPlatform(UA.androidFirefox, 5)).toBe('android')
  })

  it('falls back to the browser menu elsewhere', () => {
    expect(installPlatform(UA.androidChrome, 5)).toBe('android')
    expect(installPlatform(UA.winEdge, 0)).toBe('other')
  })
})
