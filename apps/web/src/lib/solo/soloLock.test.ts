import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Node has Web Locks and BroadcastChannel: one process stands for the browser, and a raw
// `navigator.locks.request` or a second channel for another browser tab.
type LockModule = typeof import('./soloLock')
let lock: LockModule

const others: (() => void)[] = []

/** Another browser tab holding the workspace until the returned function is called. */
async function otherTabHolds(): Promise<() => void> {
  let letGo!: () => void
  const held = new Promise<void>((resolve) => {
    void navigator.locks.request('codehop-solo', () => {
      resolve()
      return new Promise<void>((r) => (letGo = r))
    })
  })
  await held
  others.push(letGo)
  return letGo
}

async function isHeld(): Promise<boolean> {
  const state = await navigator.locks.query()
  return (state.held ?? []).some((l) => l.name === 'codehop-solo')
}

beforeEach(async () => {
  vi.resetModules()
  lock = await import('./soloLock')
})

afterEach(async () => {
  vi.unstubAllGlobals()
  lock.releaseSoloLock()
  for (const letGo of others.splice(0)) letGo()
  await vi.waitFor(async () => expect(await isHeld()).toBe(false))
})

describe('soloLock', () => {
  it('holds the workspace until released', async () => {
    expect(await lock.acquireSoloLock(() => undefined)).toBe('held')
    expect(await isHeld()).toBe(true)
    lock.releaseSoloLock()
    await vi.waitFor(async () => expect(await isHeld()).toBe(false))
  })

  it('is busy while another tab holds it', async () => {
    await otherTabHolds()
    expect(await lock.acquireSoloLock(() => undefined)).toBe('busy')
  })

  it('lets go only once what is still writing has finished', async () => {
    await lock.acquireSoloLock(() => undefined)
    let finish!: () => void
    lock.releaseSoloLock(new Promise<void>((r) => (finish = r)))
    await new Promise((r) => setTimeout(r, 20))
    expect(await isHeld()).toBe(true)
    finish()
    await vi.waitFor(async () => expect(await isHeld()).toBe(false))
  })

  it('a takeover request makes the holder lose it, then let go', async () => {
    const order: string[] = []
    let finish!: () => void
    await lock.acquireSoloLock(() => {
      order.push('lost')
      // What the session does: stop writing, release after the last save.
      lock.releaseSoloLock(new Promise<void>((r) => (finish = r)))
    })

    const other = new BroadcastChannel('codehop-solo')
    other.postMessage({ type: 'release' })
    other.close()
    await vi.waitFor(() => expect(order).toEqual(['lost']))
    expect(await isHeld()).toBe(true)
    finish()
    await vi.waitFor(async () => expect(await isHeld()).toBe(false))
  })

  it('a holder whose onLost does not release still lets go', async () => {
    const onLost = vi.fn()
    await lock.acquireSoloLock(onLost)
    const other = new BroadcastChannel('codehop-solo')
    other.postMessage({ type: 'release' })
    other.close()
    await vi.waitFor(async () => expect(await isHeld()).toBe(false))
    expect(onLost).toHaveBeenCalledOnce()
  })

  it('ignores takeover requests once released', async () => {
    const onLost = vi.fn()
    await lock.acquireSoloLock(onLost)
    lock.releaseSoloLock()
    const other = new BroadcastChannel('codehop-solo')
    other.postMessage({ type: 'release' })
    other.close()
    await new Promise((r) => setTimeout(r, 20))
    expect(onLost).not.toHaveBeenCalled()
  })

  it('released before granted, then asked again (StrictMode): the second one holds it', async () => {
    const first = lock.acquireSoloLock(() => undefined)
    lock.releaseSoloLock()
    const second = lock.acquireSoloLock(() => undefined)
    expect(await first).toBe('busy')
    expect(await second).toBe('held')
    expect(await isHeld()).toBe(true)
  })

  it('a takeover waits for the holder to let go', async () => {
    const letGo = await otherTabHolds()
    const takeover = lock.requestSoloTakeover()
    setTimeout(letGo, 20)
    await takeover
    expect(await lock.acquireSoloLock(() => undefined)).toBe('held')
  })

  it('without Web Locks, the workspace is always held', async () => {
    vi.stubGlobal('navigator', {})
    expect(await lock.acquireSoloLock(() => undefined)).toBe('held')
    await lock.requestSoloTakeover()
    lock.releaseSoloLock()
  })
})
