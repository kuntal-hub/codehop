/**
 * Thin, exception-safe wrappers around Web Storage (private modes and disabled storage throw).
 *
 * localStorage holds only: clientId, displayName, UI preferences (theme, panel sizes, chat mode,
 * what to do with chat files, recent emoji, …) and
 * "your people" (public ids and names of the hosts and members you met, see store/people.ts), and
 * when you cleared a room's chat for yourself (times only, see lib/chat/clearedChat.ts).
 * sessionStorage holds only the current room's sessionToken and hostSecret, and the code of the
 * room chat mode was exited in.
 */
const PREFIX = 'cs.'

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

export const local = {
  get: (key: string): string | null => safe(() => localStorage.getItem(PREFIX + key), null),
  set: (key: string, value: string): void => {
    safe(() => {
      localStorage.setItem(PREFIX + key, value)
    }, undefined)
  },
  remove: (key: string): void => {
    safe(() => {
      localStorage.removeItem(PREFIX + key)
    }, undefined)
  },
  /** Calls `fn` when another tab changes `key` (or clears storage), until the returned stop. */
  onChange: (key: string, fn: () => void): (() => void) => {
    const listener = (e: StorageEvent) => {
      if (e.key === null || e.key === PREFIX + key) fn()
    }
    window.addEventListener('storage', listener)
    return () => {
      window.removeEventListener('storage', listener)
    }
  },
}

export const session = {
  get: (key: string): string | null => safe(() => sessionStorage.getItem(PREFIX + key), null),
  set: (key: string, value: string): void => {
    safe(() => {
      sessionStorage.setItem(PREFIX + key, value)
    }, undefined)
  },
  remove: (key: string): void => {
    safe(() => {
      sessionStorage.removeItem(PREFIX + key)
    }, undefined)
  },
}

/** Storage adapter for react-resizable-panels (namespaced, exception-safe). */
export const layoutStorage = {
  getItem: (key: string): string | null => local.get(`layout.${key}`),
  setItem: (key: string, value: string): void => {
    local.set(`layout.${key}`, value)
  },
}
