import { z } from 'zod'
import { FILE_LIMITS, LIMITS, VOICE_LIMITS } from './constants'

// ---------------------------------------------------------------------------
// File names and text
// ---------------------------------------------------------------------------

const MAX_NAME_CHARS = 255
/** Longest extension kept whole when a name is cut. */
const MAX_EXTENSION_CHARS = 20

/**
 * C0/C1 controls, and invisible format characters (\p{Cf}): zero-width characters, and the
 * bidirectional overrides and isolates (U+202A-U+202E, U+2066-U+2069) that make
 * "invoice<RLO>fdp.exe" display as "invoiceexe.pdf".
 */
// eslint-disable-next-line no-control-regex
const FILE_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\p{Cf}]/gu

/** Cuts to `max` UTF-16 units without leaving half of a surrogate pair at the end. */
function cutEnd(text: string, max: number): string {
  if (text.length <= max) return text
  const code = text.charCodeAt(max - 1)
  const end = code >= 0xd800 && code <= 0xdbff ? max - 1 : max
  return text.slice(0, end)
}

/**
 * A safe file name: the base name only (folders removed), without control characters or slashes,
 * at most 255 characters (cut in the middle, keeping the extension). Never empty.
 */
export function sanitizeFileName(name: string): string {
  const cleaned = name.replace(FILE_CONTROL_CHARS, '')
  const base = cleaned
    .slice(Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\')) + 1)
    .trim()
  if (base === '' || base === '.' || base === '..') return 'file'
  if (base.length <= MAX_NAME_CHARS) return base
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 && base.length - dot <= MAX_EXTENSION_CHARS ? base.slice(dot) : ''
  const head = cutEnd(base, MAX_NAME_CHARS - ext.length).trimEnd()
  return head === '' ? 'file' : head + ext
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB']

/** "512 B", "2.4 MB", "25 MB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`
  let unit = 0
  let value = n
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit++
  }
  let text = value < 10 ? value.toFixed(1) : String(Math.round(value))
  // Rounding may reach the next unit (1023.96 KB -> 1024 KB).
  if (Number(text) >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit++
    text = value < 10 ? value.toFixed(1) : String(Math.round(value))
  }
  return `${text.replace(/\.0$/, '')} ${SIZE_UNITS[unit]}`
}

/** "0:07", "12:30". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
}

const CLIP = '\u{1F4CE}'
const MICROPHONE = '\u{1F3A4}'

const voiceText = (voice: VoiceInfo): string =>
  `${MICROPHONE} Voice message (${formatDuration(voice.durationMs)})`

/** The text a file message has in exports. */
export function fileMessageText(file: ChatFile): string {
  return file.voice ? voiceText(file.voice) : `${CLIP} ${file.name} (${formatBytes(file.size)})`
}

/** The text a file message has in a reply quote. */
export function fileQuoteText(file: ChatFile): string {
  return file.voice ? voiceText(file.voice) : `${CLIP} ${file.name}`
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** What makes an audio file a voice message: recorded in the chat, and played there. */
export const voiceInfoSchema = z.object({
  /** Recorded files often don't say how long they are, so the message does. */
  durationMs: z.int().min(0).max(VOICE_LIMITS.maxDurationMs),
  /** Loudness over time, one hex digit per bar; empty if it couldn't be measured. */
  peaks: z
    .string()
    .max(VOICE_LIMITS.peaks)
    .regex(/^[0-9a-f]*$/),
})

/** What a file message says about its file. The bytes never go through the server. */
export const chatFileSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(MAX_NAME_CHARS)
    .refine((n) => sanitizeFileName(n) === n, 'File name is not a plain name'),
  size: z.int().min(1).max(LIMITS.maxFileBytes),
  /** MIME type; may be empty. */
  type: z.string().max(100),
  /** SHA-256 of the contents, lowercase hex. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  voice: voiceInfoSchema.optional(),
})

/** Setup traffic between the two connections of a transfer, relayed by the server. */
export const fileSignalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('offer'), sdp: z.string().max(FILE_LIMITS.maxSdpBytes) }),
  z.object({ kind: z.literal('answer'), sdp: z.string().max(FILE_LIMITS.maxSdpBytes) }),
  z.object({
    kind: z.literal('ice'),
    candidate: z.string().max(4096),
    sdpMid: z.string().max(256).nullable(),
    sdpMLineIndex: z.int().min(0).nullable(),
  }),
  z.object({ kind: z.literal('end-of-candidates') }),
  /** ECDH P-256 public key (raw, base64) for the relay's end-to-end encryption. */
  z.object({
    kind: z.literal('key'),
    publicKey: z
      .string()
      .max(256)
      .regex(/^[A-Za-z0-9+/_-]+={0,2}$/),
  }),
])

export type ChatFile = z.infer<typeof chatFileSchema>
export type VoiceInfo = z.infer<typeof voiceInfoSchema>
export type FileSignal = z.infer<typeof fileSignalSchema>
