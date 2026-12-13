import { z } from 'zod'
import { DEFAULT_MAX_PARTICIPANTS, LIMITS, ROOM_CODE_REGEX } from './constants'

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const roomCodeSchema = z.string().regex(ROOM_CODE_REGEX)

/** Device id kept in localStorage. Treated as a secret: never sent to other clients. */
export const clientIdSchema = z.uuid()

/**
 * Public, per-room member id that other clients see. Derived on the server from the room code and
 * the private clientId, so it is stable across reconnects and server restarts but does not reveal
 * the clientId.
 */
export const memberIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16}$/)

/** 32 random bytes, base64url without padding. */
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/

export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.maxNameLength)
  .refine((s) => !CONTROL_CHARS.test(s), 'Name contains control characters')

export const joinModeSchema = z.enum(['auto', 'ask'])

export const exportPolicySchema = z.object({
  mode: z.enum(['all', 'selected', 'none']),
  allowed: z.array(memberIdSchema).max(LIMITS.maxParticipants),
})

export const roomSettingsSchema = z.object({
  maxParticipants: z.int().min(LIMITS.minParticipants).max(LIMITS.maxParticipants),
  joinMode: joinModeSchema,
  exportPolicy: exportPolicySchema,
})

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxParticipants: DEFAULT_MAX_PARTICIPANTS,
  joinMode: 'auto',
  exportPolicy: { mode: 'all', allowed: [] },
}

export const roleSchema = z.enum(['host', 'member'])

// ---------------------------------------------------------------------------
// Views (what the server sends about a room). Non-host views are strict objects
// with no `ip` field, so an IP can never be smuggled through a member view.
// ---------------------------------------------------------------------------

export const memberViewSchema = z.strictObject({
  memberId: memberIdSchema,
  name: z.string().max(LIMITS.maxNameLength),
  deviceLabel: z.string().max(LIMITS.maxDeviceLabelLength),
  role: roleSchema,
  joinedAt: z.number(),
  online: z.boolean(),
  lastSeen: z.number(),
})

export const hostMemberViewSchema = memberViewSchema.extend({
  ip: z.string().max(64),
})

const roomViewBase = {
  code: roomCodeSchema,
  createdAt: z.number(),
  hostMemberId: memberIdSchema,
  settings: roomSettingsSchema,
  /** The receiving client's own member id. */
  you: memberIdSchema,
}

export const roomViewSchema = z.discriminatedUnion('viewerRole', [
  z.object({
    ...roomViewBase,
    viewerRole: z.literal('member'),
    members: z.array(memberViewSchema),
  }),
  z.object({
    ...roomViewBase,
    viewerRole: z.literal('host'),
    members: z.array(hostMemberViewSchema),
  }),
])

export const errorCodeSchema = z.enum([
  'not_found',
  'full',
  'blocked',
  'rate_limited',
  'max_rooms',
  'invalid_message',
  'hello_required',
  'not_in_room',
  'already_in_room',
  'forbidden',
  'server_error',
])

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    clientId: clientIdSchema,
    name: displayNameSchema,
    bootIdSeen: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('room:create'),
    settings: roomSettingsSchema.partial().optional(),
  }),
  z.object({
    type: z.literal('room:join'),
    code: roomCodeSchema,
    sessionToken: tokenSchema.optional(),
  }),
  z.object({ type: z.literal('room:leave') }),
  z.object({ type: z.literal('heartbeat') }),
  z.object({ type: z.literal('me:rename'), name: displayNameSchema }),
])

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    bootId: z.string(),
    uptimeSec: z.number(),
  }),
  z.object({
    type: z.literal('room:joined'),
    state: roomViewSchema,
    sessionToken: tokenSchema,
    hostSecret: tokenSchema.optional(),
  }),
  z.object({
    type: z.literal('room:error'),
    code: errorCodeSchema,
    message: z.string(),
    /** The client message type that caused the error, if any. */
    requestType: z.string().optional(),
  }),
  z.object({
    type: z.literal('member:joined'),
    member: z.union([hostMemberViewSchema, memberViewSchema]),
  }),
  z.object({
    type: z.literal('member:updated'),
    member: z.union([hostMemberViewSchema, memberViewSchema]),
  }),
  z.object({ type: z.literal('member:left'), memberId: memberIdSchema }),
])

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RoomSettings = z.infer<typeof roomSettingsSchema>
export type JoinMode = z.infer<typeof joinModeSchema>
export type ExportPolicy = z.infer<typeof exportPolicySchema>
export type Role = z.infer<typeof roleSchema>
export type MemberView = z.infer<typeof memberViewSchema>
export type HostMemberView = z.infer<typeof hostMemberViewSchema>
export type RoomView = z.infer<typeof roomViewSchema>
export type ErrorCode = z.infer<typeof errorCodeSchema>

export type ClientMessage = z.infer<typeof clientMessageSchema>
export type ClientMessageType = ClientMessage['type']
export type ClientMessageOf<T extends ClientMessageType> = Extract<ClientMessage, { type: T }>

export type ServerMessage = z.infer<typeof serverMessageSchema>
export type ServerMessageType = ServerMessage['type']
export type ServerMessageOf<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

function parseJson<T>(raw: string, schema: z.ZodType<T>): ParseResult<T> {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'Malformed JSON' }
  }
  const result = schema.safeParse(data)
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, error: result.error.issues[0]?.message ?? 'Invalid message' }
}

export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  return parseJson(raw, clientMessageSchema)
}

export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  return parseJson(raw, serverMessageSchema)
}
