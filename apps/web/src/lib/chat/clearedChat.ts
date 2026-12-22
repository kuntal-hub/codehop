import { local } from '@/lib/storage'

/*
 * Which chat history the user cleared for themselves: room code → server time of the newest cleared
 * message. Kept in localStorage (times only, never messages) so a reload, a reconnect or joining
 * again doesn't bring the history back. Only the latest few rooms are remembered.
 */

const KEY = 'chatCleared'
const MAX_ROOMS = 20

function load(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(local.get(KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number'),
    )
  } catch {
    return {}
  }
}

export function loadClearedAt(code: string): number | null {
  return load()[code] ?? null
}

export function saveClearedAt(code: string, at: number): void {
  const latest = Object.entries({ ...load(), [code]: at })
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_ROOMS)
  local.set(KEY, JSON.stringify(Object.fromEntries(latest)))
}

/** Calls `fn` when another browser tab clears a chat, until the returned stop. */
export function onClearedElsewhere(fn: () => void): () => void {
  return local.onChange(KEY, fn)
}
