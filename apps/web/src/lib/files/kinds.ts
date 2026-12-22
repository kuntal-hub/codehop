/*
 * What sort of file a chat file is: which ones can be shown in the chat, and which ones the
 * auto-download setting covers.
 */

export const FILE_KINDS = ['image', 'video', 'audio', 'document', 'other'] as const
export type FileKind = (typeof FILE_KINDS)[number]

interface FileInfo {
  name: string
  type: string
  /** Set on voice messages. */
  voice?: unknown
}

/**
 * Types the browser may show, by extension. Nothing here can run code: SVG and HTML are left out on
 * purpose, and what is shown gets one of these types, never one the sender made up.
 */
const SHOWN: Partial<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
}
const SHOWN_TYPES = new Set([...Object.values(SHOWN), 'audio/webm'])

/** Types that say nothing, or other names for ones on the list: the extension decides then. */
const VAGUE_TYPES = new Set([
  '',
  'application/octet-stream',
  'image/jpg',
  'video/x-m4v',
  'audio/mp3',
  'audio/x-m4a',
  'audio/x-wav',
  'audio/x-flac',
])

/** Extensions of each kind that aren't shown in the chat. */
const NOT_SHOWN: Partial<Record<FileKind, string>> = {
  image: 'svg heic heif tif tiff ico',
  video: 'mkv avi wmv flv 3gp mpg mpeg',
  audio: 'wma aiff aif mid midi amr',
  document:
    'pdf txt md csv tsv log rtf doc docx xls xlsx ppt pptx odt ods odp epub json xml yaml yml',
}

const kindOfType = (type: string): Preview['kind'] =>
  type.slice(0, type.indexOf('/')) as Preview['kind']

const KIND_BY_EXTENSION = new Map<string, FileKind>()
for (const [ext, type] of Object.entries(SHOWN)) {
  if (type !== undefined) KIND_BY_EXTENSION.set(ext, kindOfType(type))
}
for (const kind of FILE_KINDS) {
  for (const ext of NOT_SHOWN[kind]?.split(' ') ?? []) KIND_BY_EXTENSION.set(ext, kind)
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * The kind a file is saved as. Its name decides, because the name is what the computer goes by when
 * the file is opened: a program that claims to be a picture is still a program.
 */
export function fileKind(file: FileInfo): FileKind {
  return KIND_BY_EXTENSION.get(extensionOf(file.name)) ?? 'other'
}

export interface Preview {
  kind: 'image' | 'video' | 'audio'
  /** The type to show it as. */
  type: string
}

/**
 * How a file can be shown in the chat, or null if it can't. Of all sound, only voice messages are
 * played there; a shared song stays a file to download.
 */
export function previewOf(file: FileInfo): Preview | null {
  const claimed = (file.type.split(';')[0] ?? '').trim().toLowerCase()
  const type = VAGUE_TYPES.has(claimed) ? SHOWN[extensionOf(file.name)] : claimed
  if (type === undefined || !SHOWN_TYPES.has(type)) return null
  const kind = kindOfType(type)
  return (kind === 'audio') === (file.voice !== undefined) ? { kind, type } : null
}
