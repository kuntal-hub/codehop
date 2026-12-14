import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  HOST_TRANSFER_DELAY_MS,
  INVITE_TTL_MS,
  JOIN_REQUEST_TTL_MS,
  LOCK_RELEASE_DELAY_MS,
} from '@codeshare/shared'

const DEV_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173'

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  ALLOWED_ORIGINS: z.string().default(DEV_ORIGINS),
  MAX_ROOMS: z.coerce.number().int().min(1).default(200),
  ROOM_IDLE_TTL_SEC: z.coerce.number().min(0).default(300),
  RESTORE_WINDOW_SEC: z.coerce.number().min(0).default(600),
  /**
   * How many reverse proxies in front of us append to X-Forwarded-For. 0 = use the socket address
   * (local dev). See `ip.ts`.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  LOG_LEVEL: z.enum(['info', 'silent']).default('info'),
  /** Room creations allowed per IP per minute (§5). Raised only for automated tests. */
  ROOM_CREATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(5),
  /** Join requests allowed per IP per minute (`ask` mode). Raised only for automated tests. */
  JOIN_REQUEST_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(5),
  /**
   * Key for host secrets, so the host can be recognised after a restart (§9). Without it a random
   * key is made at boot and the host role isn't restored. Set it in production (render.yaml).
   */
  HOST_SECRET_KEY: z.string().min(32).optional(),
  /** Server-wide budget for chat and tab text, in MB (Render's free tier has 512 MB of RAM). */
  CONTENT_BUDGET_MB: z.coerce.number().min(1).default(200),
  /** Test-only: exposes POST /__test/restart, which wipes all state like a restart. */
  ENABLE_TEST_RESET: z.enum(['0', '1']).default('0'),
  /**
   * Diagnostic: exposes GET /debug/ip, which shows callers how their own IP reaches the server
   * (to choose TRUST_PROXY_HOPS on a new host). Turn it off again afterwards.
   */
  ENABLE_IP_DEBUG: z.enum(['0', '1']).default('0'),
  /** Set to `true` by Render on its services. */
  RENDER: z.string().optional(),
})

export interface RateLimitConfig {
  limit: number
  windowMs: number
}

export interface ServerConfig {
  port: number
  allowedOrigins: string[]
  maxRooms: number
  roomIdleTtlMs: number
  restoreWindowMs: number
  trustProxyHops: number
  logLevel: 'info' | 'silent'
  hostSecretKey: string
  /** True when HOST_SECRET_KEY was not set (a random per-boot key is used). */
  hostSecretKeyEphemeral: boolean
  contentBudgetBytes: number
  enableTestReset: boolean
  enableIpDebug: boolean
  /** Interval for WebSocket ping/pong liveness checks. */
  pingIntervalMs: number
  maxPayloadBytes: number
  /** Auto-unlock delay after a tab owner disconnects (§8). */
  lockReleaseMs: number
  /** Host hand-over delay after the host disconnects. */
  hostTransferMs: number
  /** Lifetime of an `ask`-mode join request. */
  joinRequestTtlMs: number
  /** Lifetime of a host's invitation to one of their people. */
  inviteTtlMs: number
  rateLimits: {
    /** Invitations sent per socket. */
    invites: RateLimitConfig
    /** Room creations per IP (§5). */
    roomCreates: RateLimitConfig
    /** Failed room-code attempts per IP (§5). */
    failedJoins: RateLimitConfig
    /** Join requests per IP (`ask` mode). */
    joinRequests: RateLimitConfig
    /** General per-socket message limit (§13). */
    socketMessages: RateLimitConfig
    /** Invalid messages per socket before disconnecting (§13). */
    invalidMessages: RateLimitConfig
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = envSchema.parse(env)
  // The restart endpoint lets anyone wipe every room: never on a real deployment.
  if (parsed.ENABLE_TEST_RESET === '1' && parsed.RENDER !== undefined && parsed.RENDER !== '') {
    throw new Error('ENABLE_TEST_RESET must not be set on Render (it is for local E2E tests only).')
  }
  return {
    port: parsed.PORT,
    allowedOrigins: parseOrigins(parsed.ALLOWED_ORIGINS),
    maxRooms: parsed.MAX_ROOMS,
    roomIdleTtlMs: parsed.ROOM_IDLE_TTL_SEC * 1000,
    restoreWindowMs: parsed.RESTORE_WINDOW_SEC * 1000,
    trustProxyHops: parsed.TRUST_PROXY_HOPS,
    logLevel: parsed.LOG_LEVEL,
    hostSecretKey: parsed.HOST_SECRET_KEY ?? randomBytes(32).toString('base64url'),
    hostSecretKeyEphemeral: parsed.HOST_SECRET_KEY === undefined,
    contentBudgetBytes: parsed.CONTENT_BUDGET_MB * 1024 * 1024,
    enableTestReset: parsed.ENABLE_TEST_RESET === '1',
    enableIpDebug: parsed.ENABLE_IP_DEBUG === '1',
    pingIntervalMs: 30_000,
    maxPayloadBytes: 512 * 1024,
    lockReleaseMs: LOCK_RELEASE_DELAY_MS,
    hostTransferMs: HOST_TRANSFER_DELAY_MS,
    joinRequestTtlMs: JOIN_REQUEST_TTL_MS,
    inviteTtlMs: INVITE_TTL_MS,
    rateLimits: {
      invites: { limit: 10, windowMs: 60_000 },
      roomCreates: { limit: parsed.ROOM_CREATE_LIMIT_PER_MIN, windowMs: 60_000 },
      failedJoins: { limit: 10, windowMs: 60_000 },
      joinRequests: { limit: parsed.JOIN_REQUEST_LIMIT_PER_MIN, windowMs: 60_000 },
      socketMessages: { limit: 30, windowMs: 10_000 },
      invalidMessages: { limit: 20, windowMs: 60_000 },
    },
  }
}

export function parseOrigins(value: string): string[] {
  return value
    .split(',')
    .map((s) => normalizeOrigin(s))
    .filter((s) => s !== '')
}

export function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase()
}
