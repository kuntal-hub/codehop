import { isHexColor, LIMITS } from '@codeshare/shared'
import type { Awareness } from 'y-protocols/awareness'

export interface PresenceUser {
  name: string
  memberId: string
  color: string
  colorLight: string
}

/**
 * Reads the `user` field of a remote awareness state defensively. The server already rewrites it
 * with the member's real identity, but anything that ends up in CSS must be validated here too.
 */
export function readPresenceUser(state: unknown): PresenceUser | null {
  if (typeof state !== 'object' || state === null) return null
  const user = (state as { user?: unknown }).user
  if (typeof user !== 'object' || user === null) return null
  const { name, memberId, color, colorLight } = user as Record<string, unknown>
  if (typeof name !== 'string' || typeof memberId !== 'string' || !isHexColor(color)) return null
  return {
    // eslint-disable-next-line no-control-regex
    name: name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.maxNameLength),
    memberId,
    color,
    colorLight:
      typeof colorLight === 'string' && /^#[0-9a-f]{8}$/i.test(colorLight)
        ? colorLight
        : `${color}33`,
  }
}

/** Escapes text for use inside a double-quoted CSS string. */
export function cssString(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&').replace(/[\n\r\f]/g, ' ')}"`
}

/**
 * y-monaco publishes the local selection as `selection`, y-codemirror as `cursor`; both are
 * `{ anchor, head }` of Yjs relative positions. Mirroring one into the other lets desktop and
 * phone users see each other's cursors.
 */
export function mirrorCursorFields(awareness: Awareness): () => void {
  let last = ''
  const handler = ({ updated, added }: { updated: number[]; added: number[] }) => {
    const self = awareness.clientID
    if (!updated.includes(self) && !added.includes(self)) return
    const state = awareness.getLocalState() as { selection?: unknown; cursor?: unknown } | null
    if (!state) return
    const selection = JSON.stringify(state.selection ?? null)
    const cursor = JSON.stringify(state.cursor ?? null)
    if (selection === cursor) {
      last = selection
      return
    }
    // Whichever field changed since we last aligned them is the source.
    if (selection !== last) {
      last = selection
      awareness.setLocalStateField('cursor', state.selection ?? null)
    } else {
      last = cursor
      awareness.setLocalStateField('selection', state.cursor ?? null)
    }
  }
  awareness.on('change', handler)
  return () => {
    awareness.off('change', handler)
  }
}
