import { z } from 'zod'
import { LIMITS } from './constants'
import { TAB_LANGUAGES, fileNameForTab, type TabLanguage } from './languages'
import {
  roomCodeSchema,
  roomSettingsSchema,
  tabLanguageSchema,
  ulidSchema,
  type ExportPolicy,
  type RoomSettings,
} from './protocol'
import { messageExcerpt, utf8ByteLength } from './text'

/*
 * The room export (§10). Built in the browser from what it already holds. It carries names, chat
 * and tab content only: never IPs, clientIds or memberIds.
 */

export const EXPORT_SCHEMA_VERSION = 1

export const exportMessageSchema = z.object({
  id: ulidSchema,
  authorName: z.string().max(LIMITS.maxNameLength),
  text: z
    .string()
    .max(LIMITS.maxMessageBytes)
    .refine((s) => utf8ByteLength(s) <= LIMITS.maxMessageBytes, 'Message is larger than 100 KB'),
  createdAt: z.number(),
  editedAt: z.number().optional(),
  /** A server announcement (e.g. "Ben is now the host."). */
  system: z.literal(true).optional(),
  /** Id of the message this one replies to (it may not be in the export). */
  replyTo: ulidSchema.optional(),
})

export const exportTabSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.maxTabTitleLength),
  language: tabLanguageSchema,
  content: z
    .string()
    .max(LIMITS.maxTabBytes)
    .refine((s) => utf8ByteLength(s) <= LIMITS.maxTabBytes, 'Tab is larger than 1 MB'),
})

export const roomExportSchema = z.object({
  schemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
  roomCode: roomCodeSchema,
  /** ISO 8601. */
  exportedAt: z.string().max(40),
  settings: roomSettingsSchema,
  participants: z.array(z.object({ name: z.string().max(LIMITS.maxNameLength) })).max(200),
  messages: z.array(exportMessageSchema).max(LIMITS.maxMessages),
  tabs: z.array(exportTabSchema).max(LIMITS.maxTabs),
})

export type ExportMessage = z.infer<typeof exportMessageSchema>
export type ExportTab = z.infer<typeof exportTabSchema>
export type RoomExport = z.infer<typeof roomExportSchema>

export type ParsedExport =
  | { ok: true; value: RoomExport }
  | { ok: false; reason: 'not_json' | 'not_export' | 'newer' | 'invalid'; message: string }

/** Validates an export file's text, with a message the user can act on. */
export function parseRoomExport(text: string): ParsedExport {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not_json', message: 'This file isn’t valid JSON.' }
  }
  if (typeof data !== 'object' || data === null || !('schemaVersion' in data)) {
    return { ok: false, reason: 'not_export', message: 'This isn’t a Codehop export.' }
  }
  const version = data.schemaVersion
  if (typeof version === 'number' && version > EXPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      reason: 'newer',
      message: 'This export was made by a newer version of Codehop.',
    }
  }
  const parsed = roomExportSchema.safeParse(data)
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid',
      message: 'This export is damaged or incomplete, so it can’t be imported.',
    }
  }
  return { ok: true, value: parsed.data }
}

/** Whether a member may use the Export button (§6, §10). The host always may. */
export function canExport(policy: ExportPolicy, memberId: string, isHost: boolean): boolean {
  if (isHost) return true
  if (policy.mode === 'all') return true
  if (policy.mode === 'none') return false
  return policy.allowed.includes(memberId)
}

/** Settings as written to an export: the allow-list holds memberIds, so it is left out. */
export function exportableSettings(settings: RoomSettings): RoomSettings {
  return { ...settings, exportPolicy: { mode: settings.exportPolicy.mode, allowed: [] } }
}

// ---------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')

/** Local `YYYY-MM-DD`. */
export function localDate(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local `YYYY-MM-DD HH:mm`. */
export function localDateTime(ms: number): string {
  const d = new Date(ms)
  return `${localDate(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** `codehop-K7Q4MX-2026-12-14.md` */
export function exportFileName(roomCode: string, ext: string, now: number): string {
  return `codehop-${roomCode}-${localDate(now)}.${ext}`
}

/** `codehop-solo-2026-12-19.zip` */
export function soloExportFileName(ext: string, now: number): string {
  return `codehop-solo-${localDate(now)}.${ext}`
}

/** One file name per tab, numbered when two would clash (`main.ts`, `main-2.ts`). */
export function tabFileNames(tabs: { title: string; language: TabLanguage }[]): string[] {
  const taken = new Set<string>(['chat.md'])
  return tabs.map((tab) => {
    const name = fileNameForTab(tab.title, tab.language)
    const dot = name.lastIndexOf('.')
    const base = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    let candidate = name
    for (let n = 2; taken.has(candidate.toLowerCase()); n++)
      candidate = `${base}-${String(n)}${ext}`
    taken.add(candidate.toLowerCase())
    return candidate
  })
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/** A code fence longer than any run of backticks inside `content`. */
export function fenceFor(content: string): string {
  let longest = 0
  for (const run of content.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  return '`'.repeat(Math.max(3, longest + 1))
}

function fenced(content: string, language: TabLanguage): string {
  const fence = fenceFor(content)
  const hint = language === 'plaintext' ? '' : language
  const body = content.endsWith('\n') ? content : `${content}\n`
  return `${fence}${hint}\n${body}${fence}`
}

/** A section per tab (a blank line, `## title`, a blank line, the fenced content). */
function tabSections(tabs: RoomExport['tabs']): string[] {
  return tabs.flatMap((tab) => ['', `## ${tab.title}`, '', fenced(tab.content, tab.language)])
}

export interface MarkdownOptions {
  /** Formats timestamps; local `YYYY-MM-DD HH:mm` by default. */
  formatTime?: (ms: number) => string
}

/** The chat transcript (also `chat.md` in the zip). */
export function chatMarkdown(data: RoomExport, opts: MarkdownOptions = {}): string {
  const time = opts.formatTime ?? localDateTime
  const byId = new Map(data.messages.map((m) => [m.id, m]))
  const parts: string[] = []
  for (const m of data.messages) {
    if (m.system) {
      parts.push(`_${m.text}_ · ${time(m.createdAt)}`)
      continue
    }
    const edited = m.editedAt !== undefined ? ' (edited)' : ''
    let quote = ''
    if (m.replyTo !== undefined) {
      const target = byId.get(m.replyTo)
      quote = target
        ? `> ↪ Reply to **${target.authorName}**: ${messageExcerpt(target.text)}\n\n`
        : '> ↪ Reply to a message that isn’t in this export\n\n'
    }
    parts.push(`**${m.authorName}** · ${time(m.createdAt)}${edited}\n\n${quote}${m.text}`)
  }
  return parts.length > 0 ? `${parts.join('\n\n')}\n` : '_No messages._\n'
}

/** The whole room as one Markdown document. */
export function roomMarkdown(data: RoomExport, opts: MarkdownOptions = {}): string {
  const time = opts.formatTime ?? localDateTime
  const code = `${data.roomCode.slice(0, 3)}-${data.roomCode.slice(3)}`
  const names = data.participants.map((p) => p.name).join(', ')
  const lines = [
    `# Codehop room ${code}`,
    '',
    `Exported ${time(Date.parse(data.exportedAt))}${names ? ` · Participants: ${names}` : ''}`,
    '',
    '## Chat',
    '',
    chatMarkdown(data, opts).trimEnd(),
  ]
  lines.push(...tabSections(data.tabs))
  return `${lines.join('\n')}\n`
}

/** The solo workspace's tabs as one Markdown document (no room, people or chat). */
export function tabsMarkdown(tabs: RoomExport['tabs'], exportedAt: number): string {
  const lines = ['# Codehop solo workspace', '', `Exported ${localDateTime(exportedAt)}`]
  lines.push(...tabSections(tabs))
  return `${lines.join('\n')}\n`
}

/** Pretty-printed JSON export. */
export function roomJson(data: RoomExport): string {
  return `${JSON.stringify(data, null, 2)}\n`
}

/** File extension for a tab language (re-exported for the zip builder). */
export function extensionFor(language: TabLanguage): string {
  return TAB_LANGUAGES[language].ext
}
