import { clientIdSchema, hostSecretSchema, tokenSchema } from '@codeshare/shared'
import { z } from 'zod'
import { local, session } from './storage'

/** RFC 4122 v4 UUID. `crypto.randomUUID` needs a secure context, so fall back for LAN dev. */
function uuidv4(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** The device's private id. Never shown to or shared with other users. */
export function getClientId(): string {
  const stored = local.get('clientId')
  if (stored !== null && clientIdSchema.safeParse(stored).success) return stored
  const id = uuidv4()
  local.set('clientId', id)
  return id
}

export function loadDisplayName(): string | null {
  const name = local.get('displayName')?.trim()
  return name ? name : null
}

export function saveDisplayName(name: string): void {
  local.set('displayName', name.trim())
}

// --- Per-room session (sessionStorage: survives a refresh, gone when the tab closes) ----------

const roomSessionSchema = z.object({
  sessionToken: tokenSchema,
  hostSecret: hostSecretSchema.optional(),
})
export type RoomSession = z.infer<typeof roomSessionSchema>

export function loadRoomSession(code: string): RoomSession | null {
  const raw = session.get(`room.${code}`)
  if (raw === null) return null
  try {
    const parsed = roomSessionSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function saveRoomSession(code: string, value: RoomSession): void {
  session.set(`room.${code}`, JSON.stringify(value))
}

export function clearRoomSession(code: string): void {
  session.remove(`room.${code}`)
}
