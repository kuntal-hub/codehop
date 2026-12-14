/** Crockford Base32 alphabet: digits plus letters without I, L, O, U. */
export const ROOM_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const ROOM_CODE_LENGTH = 6
export const ROOM_CODE_REGEX = /^[0-9A-HJKMNP-TV-Z]{6}$/

export const LIMITS = {
  maxNameLength: 40,
  maxDeviceLabelLength: 80,
  maxMessageBytes: 100 * 1024,
  maxTabBytes: 1024 * 1024,
  maxTabs: 10,
  maxTabTitleLength: 80,
  minParticipants: 2,
  maxParticipants: 20,
  maxMessages: 500,
} as const

export const DEFAULT_MAX_PARTICIPANTS = 10

/** Delays from §6 and §8. */
export const HOST_TRANSFER_DELAY_MS = 60_000
export const LOCK_RELEASE_DELAY_MS = 60_000
export const JOIN_REQUEST_TTL_MS = 120_000
/** How long a host's invitation to one of their people stays open. */
export const INVITE_TTL_MS = 120_000

/** App-level heartbeat while the page is visible (§9). */
export const HEARTBEAT_INTERVAL_MS = 4 * 60_000

/** Paths served by the backend. */
export const PATHS = {
  health: '/health',
  control: '/control',
  collab: '/collab',
} as const
