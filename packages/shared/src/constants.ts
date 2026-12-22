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
  /** Largest file that can be shared in chat. */
  maxFileBytes: 25 * 1024 * 1024,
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
  relay: '/relay',
} as const

/** Voice messages in chat. */
export const VOICE_LIMITS = {
  maxDurationMs: 10 * 60_000,
  /** Bars of the little waveform, one hex digit each. */
  peaks: 40,
} as const

/** File sharing in chat: transfer, signaling and relay limits. */
export const FILE_LIMITS = {
  /** Files sent per pick; the rest are dropped. */
  maxPerPick: 5,
  maxDownloadsPerRequester: 3,
  maxUploadsPerHolder: 4,
  /** A transfer with no setup traffic for this long is dropped (unless its relay is running). */
  setupTimeoutMs: 120_000,
  /** The data channel must open within this, or the transfer falls back to the relay. */
  directOpenTimeoutMs: 10_000,
  chunkBytes: 16 * 1024,
  relayTicketTtlMs: 30_000,
  relayIdleMs: 30_000,
  /** A relay is closed after this long however busy it is (25 MB at ~42 KB/s fits). */
  relayMaxMs: 10 * 60_000,
  relayMaxFrameBytes: 64 * 1024,
  relayMaxServer: 20,
  relayMaxPerIp: 4,
  /** `file:signal` frames per minute per socket. */
  signalLimitPerMin: 200,
  maxSdpBytes: 16 * 1024,
} as const
