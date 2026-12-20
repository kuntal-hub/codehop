import { afterEach, describe, expect, it, vi } from 'vitest'
import { canShareFiles } from './secure'

describe('canShareFiles', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is false without a secure context', () => {
    vi.stubGlobal('isSecureContext', false)
    expect(canShareFiles()).toBe(false)
  })

  it('is true on a secure page with crypto.subtle', () => {
    vi.stubGlobal('isSecureContext', true)
    expect(canShareFiles()).toBe(true)
  })

  it('is false when crypto.subtle is missing', () => {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('crypto', {})
    expect(canShareFiles()).toBe(false)
  })
})
