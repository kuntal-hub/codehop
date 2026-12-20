import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserPermission } from './system'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('browserPermission', () => {
  it("returns 'unsupported' when the browser has no Notification API", () => {
    vi.stubGlobal('Notification', undefined)
    expect(browserPermission()).toBe('unsupported')
  })

  it("returns the browser's permission when the API exists", () => {
    vi.stubGlobal('Notification', { permission: 'denied' })
    expect(browserPermission()).toBe('denied')
    vi.stubGlobal('Notification', { permission: 'granted' })
    expect(browserPermission()).toBe('granted')
  })
})
