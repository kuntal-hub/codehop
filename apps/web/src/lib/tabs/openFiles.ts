import { LIMITS, tabLanguageFromFileName, type TabLanguage, type TabMeta } from '@codehop/shared'

/*
 * Turning files from the user's computer into tabs: which ones can open, under what name, and why
 * the others can't. Kept free of the DOM and the store so it can be tested on its own.
 */

/** A picked or dropped file (a `File` fits). `folder` marks a dropped folder. */
export interface LocalFileLike {
  name: string
  size: number
  folder?: boolean
  arrayBuffer(): Promise<ArrayBuffer>
}

export type SkipReason = 'too-large' | 'not-text' | 'no-room' | 'folder' | 'unreadable'

export interface PlannedTab {
  title: string
  language: TabLanguage
  content: string
}

export interface OpenPlan {
  open: PlannedTab[]
  skipped: { name: string; reason: SkipReason }[]
}

const REASONS: Record<SkipReason, string> = {
  'too-large': `larger than ${String(LIMITS.maxTabBytes / 1024 / 1024)} MB`,
  'not-text': 'not a text file',
  'no-room': `the room already has ${String(LIMITS.maxTabs)} tabs`,
  folder: 'a folder',
  unreadable: "couldn't be read",
}

/**
 * The file's text, or null when it isn't text: a NUL byte, or bytes that aren't valid UTF-8. A
 * leading BOM is dropped and line endings become `\n` (the editors work in LF).
 */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
  } catch {
    return null
  }
}

// eslint-disable-next-line no-control-regex
const UNSAFE = /[\\/\u0000-\u001f\u007f-\u009f]/g

/** `name` → `[base, ext]`, splitting at the last dot unless it starts the name (`.env`). */
function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

/** `base + suffix + ext`, shortening the base so the whole stays within a title's length. */
function fit(base: string, suffix: string, ext: string): string {
  const room = LIMITS.maxTabTitleLength - suffix.length - ext.length
  // An extension too long to keep is cut along with the rest; the number always stays, so that
  // `-2`, `-3`… keep giving new names.
  if (room < 1)
    return `${`${base}${ext}`.slice(0, LIMITS.maxTabTitleLength - suffix.length)}${suffix}`
  return `${base.slice(0, room).trimEnd() || base.slice(0, room)}${suffix}${ext}`
}

/**
 * A tab title for a file named `name`: characters a title can't hold become `-`, a long name is
 * shortened keeping its extension, and a name already in `taken` (any case) is numbered `-2`, `-3`…
 */
export function fileTitle(name: string, taken: readonly string[]): string {
  const clean = name.replace(UNSAFE, '-').trim() || 'Untitled'
  const [base, ext] = splitName(clean)
  const used = new Set(taken.map((t) => t.toLowerCase()))
  for (let n = 1; ; n++) {
    const title = fit(base, n === 1 ? '' : `-${String(n)}`, ext)
    if (!used.has(title.toLowerCase())) return title
  }
}

/** Decides, file by file in order, which files open as tabs and why the others don't. */
export async function planOpenFiles(
  files: readonly LocalFileLike[],
  tabs: readonly Pick<TabMeta, 'title'>[],
): Promise<OpenPlan> {
  const plan: OpenPlan = { open: [], skipped: [] }
  const skip = (name: string, reason: SkipReason) => {
    plan.skipped.push({ name, reason })
  }
  for (const file of files) {
    if (file.folder === true) {
      skip(file.name, 'folder')
      continue
    }
    if (file.size > LIMITS.maxTabBytes) {
      skip(file.name, 'too-large')
      continue
    }
    let bytes: ArrayBuffer
    try {
      bytes = await file.arrayBuffer()
    } catch {
      // An online-only cloud file while offline, a locked file, one moved since it was picked…
      skip(file.name, 'unreadable')
      continue
    }
    const content = decodeText(new Uint8Array(bytes))
    if (content === null) {
      skip(file.name, 'not-text')
      continue
    }
    if (tabs.length + plan.open.length >= LIMITS.maxTabs) {
      skip(file.name, 'no-room')
      continue
    }
    const title = fileTitle(file.name, [
      ...tabs.map((t) => t.title),
      ...plan.open.map((t) => t.title),
    ])
    plan.open.push({ title, language: tabLanguageFromFileName(title) ?? 'plaintext', content })
  }
  return plan
}

/** The toast after opening files: what opened, and what was skipped and why. */
export function openSummary(plan: OpenPlan): {
  ok: boolean
  message: string
  description?: string
} {
  const n = plan.open.length
  const ok = n > 0
  const message = ok ? `Opened ${String(n)} ${n === 1 ? 'file' : 'files'}` : 'No files opened'
  if (plan.skipped.length === 0) return { ok, message }
  const list = plan.skipped.map((s) => `${s.name} (${REASONS[s.reason]})`).join(', ')
  return { ok, message, description: `Skipped ${String(plan.skipped.length)}: ${list}` }
}
