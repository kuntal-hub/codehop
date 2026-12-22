import { create } from 'zustand'
import { FILE_KINDS, fileKind, type FileKind } from '@/lib/files/kinds'
import { local } from '@/lib/storage'

/**
 * What this browser does with files other people share in chat. Saved in localStorage
 * (`cs.chatFiles`), so it is the same in every room; never sent to the room.
 */

export const AUTO_DOWNLOAD_SIZES_MB = [1, 2, 5, 10, 25] as const
export type AutoDownloadSizeMb = (typeof AUTO_DOWNLOAD_SIZES_MB)[number]

export interface ChatFilePrefs {
  /** Load pictures, videos and voice messages by themselves and show them in the chat. */
  showMedia: boolean
  /** Save new files to this device as they arrive. */
  autoDownload: boolean
  /** The kinds that are saved. */
  kinds: Record<FileKind, boolean>
  /** Bigger files are left for the Download button. */
  maxMb: AutoDownloadSizeMb
}

/** Off until asked for; and even then, not archives and programs unless they are picked. */
export const DEFAULT_CHAT_FILE_PREFS: ChatFilePrefs = {
  showMedia: true,
  autoDownload: false,
  kinds: { image: true, video: true, audio: true, document: true, other: false },
  maxMb: 10,
}

const STORAGE_KEY = 'chatFiles'

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}

/** Saved settings, keeping each valid field and using the default for the rest. */
export function parseChatFilePrefs(raw: string | null): ChatFilePrefs {
  let data: unknown = null
  try {
    if (raw !== null) data = JSON.parse(raw)
  } catch {
    // Damaged: the defaults.
  }
  const d = record(data)
  const def = DEFAULT_CHAT_FILE_PREFS
  const savedKinds = record(d.kinds)
  const kinds = { ...def.kinds }
  for (const kind of FILE_KINDS) kinds[kind] = bool(savedKinds[kind], def.kinds[kind])
  return {
    showMedia: bool(d.showMedia, def.showMedia),
    autoDownload: bool(d.autoDownload, def.autoDownload),
    kinds,
    maxMb: AUTO_DOWNLOAD_SIZES_MB.find((n) => n === d.maxMb) ?? def.maxMb,
  }
}

export const useChatFilePrefs = create<ChatFilePrefs>(() =>
  parseChatFilePrefs(local.get(STORAGE_KEY)),
)

export function setChatFilePrefs(patch: Partial<ChatFilePrefs>): void {
  useChatFilePrefs.setState(patch)
  local.set(STORAGE_KEY, JSON.stringify(useChatFilePrefs.getState()))
}

/** Whether a file that just arrived is saved without asking. */
export function shouldAutoDownload(
  prefs: ChatFilePrefs,
  file: { name: string; type: string; size: number; voice?: unknown },
): boolean {
  // Voice messages are played in the chat; saving each one would only fill the downloads folder.
  if (!prefs.autoDownload || file.voice !== undefined) return false
  return prefs.kinds[fileKind(file)] && file.size <= prefs.maxMb * 1024 * 1024
}
