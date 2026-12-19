/**
 * Only one browser tab holds the solo workspace at a time (a Web Lock), so two tabs never edit
 * diverging copies of it. Another tab can ask the holder to let go (a BroadcastChannel message).
 */

const LOCK_NAME = 'codehop-solo'
const CHANNEL_NAME = 'codehop-solo'
/** How long `requestSoloTakeover` waits for the holder to let go. */
const TAKEOVER_TIMEOUT_MS = 3000

interface ReleaseMessage {
  type: 'release'
}

interface Hold {
  /** Set by `releaseSoloLock`; a hold released before it is granted lets go at once. */
  released: boolean
  /** What has to finish before the lock goes (set by `releaseSoloLock`). */
  after: Promise<unknown>
  /** Lets go of a granted lock (resolves the promise the lock callback returned). */
  letGo: (() => void) | null
  /** Stops listening for takeover requests. */
  stopListening: (() => void) | null
}

/** The hold this tab asked for last (pending or granted), until it is released. */
let current: Hold | null = null
/**
 * Settles once this tab's previous lock request is over (the lock released). A new request waits
 * for it, so leaving and entering again at once (React StrictMode) doesn't find its own lock busy.
 */
let previous: Promise<unknown> = Promise.resolve()
let channel: BroadcastChannel | null = null

function lockManager(): LockManager | undefined {
  // Missing in old browsers and outside secure contexts.
  return (navigator as Partial<Navigator>).locks
}

/** One channel for sending and listening: a channel never hears its own messages. */
function soloChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  channel ??= new BroadcastChannel(CHANNEL_NAME)
  return channel
}

function isReleaseMessage(data: unknown): data is ReleaseMessage {
  return (
    typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'release'
  )
}

/** While `hold` is granted: another tab asking for the workspace makes this tab give it up. */
function listenForTakeover(hold: Hold, onLost: () => void): void {
  const ch = soloChannel()
  if (!ch) return
  const onMessage = (event: MessageEvent) => {
    if (!isReleaseMessage(event.data) || current !== hold) return
    // `onLost` stops this tab's writes and releases (after its last save); release regardless.
    onLost()
    if (current === hold) releaseSoloLock()
  }
  ch.addEventListener('message', onMessage)
  hold.stopListening = () => {
    ch.removeEventListener('message', onMessage)
  }
}

/**
 * Takes the solo workspace for this tab if no other tab has it: `'held'` until `releaseSoloLock`,
 * `'busy'` when another tab holds it. `onLost` runs when another tab takes it over; it must stop
 * every write to the workspace (and may release with what is still to finish). Browsers without
 * Web Locks always get `'held'`.
 */
export function acquireSoloLock(onLost: () => void): Promise<'held' | 'busy'> {
  const locks = lockManager()
  if (!locks) return Promise.resolve('held')
  const hold: Hold = { released: false, after: Promise.resolve(), letGo: null, stopListening: null }
  current = hold
  return new Promise((resolve, reject) => {
    const request = previous.then(() =>
      locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (!lock || hold.released) {
          if (current === hold) current = null
          resolve('busy')
          // Released before it was granted: let go once what it was waiting for is done.
          return hold.after.catch(() => undefined)
        }
        return new Promise<void>((letGo) => {
          hold.letGo = letGo
          listenForTakeover(hold, onLost)
          resolve('held')
        })
      }),
    )
    previous = request.catch(() => undefined)
    request.catch(reject)
  })
}

/**
 * Gives up the workspace this tab holds (or asked for), once `after` settles: pass whatever is
 * still writing to the workspace, so the next tab to take it reads it complete.
 */
export function releaseSoloLock(after: Promise<unknown> = Promise.resolve()): void {
  const hold = current
  if (!hold) return
  current = null
  hold.released = true
  hold.after = after
  hold.stopListening?.()
  const letGo = hold.letGo
  if (letGo) void after.then(letGo, letGo)
}

/**
 * Asks the tab holding the workspace to let go, then waits (up to 3 s) until it has. Resolves
 * either way: whether this tab then gets the workspace is `acquireSoloLock`'s answer.
 */
export async function requestSoloTakeover(): Promise<void> {
  const locks = lockManager()
  if (!locks) return
  soloChannel()?.postMessage({ type: 'release' } satisfies ReleaseMessage)
  try {
    await locks.request(LOCK_NAME, { signal: AbortSignal.timeout(TAKEOVER_TIMEOUT_MS) }, () => {
      // Free now: let go at once so `acquireSoloLock` can take it.
    })
  } catch {
    // Timed out: the other tab still has it.
  }
}
