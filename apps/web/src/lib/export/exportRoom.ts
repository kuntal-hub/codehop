import {
  EXPORT_SCHEMA_VERSION,
  canExport,
  exportFileName,
  exportableSettings,
  fileMessageText,
  roomJson,
  roomMarkdown,
  soloExportFileName,
  tabsMarkdown,
  type RoomExport,
} from '@codehop/shared'
import { toast } from 'sonner'
import { useChat } from '@/store/chat'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { tabText } from '../tabs/tabActions'
import { buildTabsZip, buildZip } from './zip'

/*
 * Export (§10): built in the browser from what it already holds, so the server does no work.
 */

export type ExportFormat = 'markdown' | 'zip' | 'json'

export const EXPORT_FORMATS: { format: ExportFormat; label: string; icon: string }[] = [
  { format: 'markdown', label: 'Markdown (.md)', icon: 'markdown' },
  { format: 'zip', label: 'Tabs as files (.zip)', icon: 'file-zip' },
  { format: 'json', label: 'JSON (.json, can be imported)', icon: 'json' },
]

export const EXPORT_POLICY_NOTE =
  'The export policy controls this button only: anyone who can see the content can still copy it.'

/** Whether the current user may export the current room. */
export function canExportNow(): boolean {
  const { info } = useRoom.getState()
  if (!info) return false
  return canExport(info.settings.exportPolicy, info.you, info.viewerRole === 'host')
}

/** Everything the export needs, from the stores and the tabs' live documents. */
export function collectExport(now = Date.now()): RoomExport | null {
  const { info, members } = useRoom.getState()
  if (!info) return null
  const names = [...members].sort((a, b) => a.joinedAt - b.joinedAt).map((m) => m.name)
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    roomCode: info.code,
    exportedAt: new Date(now).toISOString(),
    settings: exportableSettings(info.settings),
    participants: [...new Set(names)].map((name) => ({ name })),
    messages: useChat
      .getState()
      .messages.filter((m) => m.pending !== true && m.deleted !== true)
      .map((m) => ({
        id: m.id,
        authorName: m.authorName,
        // A file message has no text; the export keeps a line about it, never the file itself.
        text: m.file ? fileMessageText(m.file) : m.text,
        createdAt: m.createdAt,
        ...(m.editedAt !== undefined ? { editedAt: m.editedAt } : {}),
        ...(m.system === true ? { system: true as const } : {}),
        ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
      })),
    tabs: useTabs.getState().tabs.map((t) => ({
      title: t.title,
      language: t.language,
      content: tabText(t.id),
    })),
  }
}

function save(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
}

/** Downloads `data` (the live room, or a copy kept after it ended) in `format`. */
export async function downloadExport(format: ExportFormat, data: RoomExport): Promise<void> {
  const now = Date.now()
  try {
    if (format === 'markdown') {
      save(
        exportFileName(data.roomCode, 'md', now),
        roomMarkdown(data),
        'text/markdown;charset=utf-8',
      )
    } else if (format === 'json') {
      save(exportFileName(data.roomCode, 'json', now), roomJson(data), 'application/json')
    } else {
      const zip = await buildZip(data)
      save(
        exportFileName(data.roomCode, 'zip', now),
        zip as Uint8Array<ArrayBuffer>,
        'application/zip',
      )
    }
  } catch {
    toast.error('Export failed. Try again.')
  }
}

export type SoloExportFormat = Exclude<ExportFormat, 'json'>

/** What solo offers: the tabs only (there is no room to import them back into). */
export const SOLO_EXPORT_FORMATS: { format: SoloExportFormat; label: string; icon: string }[] = [
  { format: 'markdown', label: 'Markdown (.md)', icon: 'markdown' },
  { format: 'zip', label: 'Tabs as files (.zip)', icon: 'file-zip' },
]

/** Downloads the solo workspace's tabs (as files in a zip, or one Markdown document). */
export function exportSolo(format: SoloExportFormat): void {
  const now = Date.now()
  const tabs = useTabs.getState().tabs.map((t) => ({
    title: t.title,
    language: t.language,
    content: tabText(t.id),
  }))
  void (async () => {
    try {
      if (format === 'markdown') {
        save(soloExportFileName('md', now), tabsMarkdown(tabs, now), 'text/markdown;charset=utf-8')
      } else {
        const zip = await buildTabsZip(tabs)
        save(soloExportFileName('zip', now), zip as Uint8Array<ArrayBuffer>, 'application/zip')
      }
    } catch {
      toast.error('Export failed. Try again.')
    }
  })()
}

/** Export of the room we are in (checks the policy). */
export function exportRoom(format: ExportFormat): void {
  if (!canExportNow()) {
    toast.error('The host has turned off export for you.')
    return
  }
  const data = collectExport()
  if (data) void downloadExport(format, data)
}
