import { chatMarkdown, tabFileNames, type RoomExport } from '@codehop/shared'

/** Builds a zip with one file per tab. `fflate` loads on first use. */
export async function buildTabsZip(tabs: RoomExport['tabs']): Promise<Uint8Array> {
  return zipFiles(tabs, {})
}

/** Builds the zip export: one file per tab plus `chat.md`. */
export async function buildZip(data: RoomExport): Promise<Uint8Array> {
  const { strToU8 } = await import('fflate')
  return zipFiles(data.tabs, { 'chat.md': strToU8(chatMarkdown(data)) })
}

async function zipFiles(
  tabs: RoomExport['tabs'],
  files: Record<string, Uint8Array>,
): Promise<Uint8Array> {
  const { zipSync, strToU8 } = await import('fflate')
  const names = tabFileNames(tabs)
  tabs.forEach((tab, i) => {
    files[names[i] ?? `tab-${String(i + 1)}.txt`] = strToU8(tab.content)
  })
  return zipSync(files)
}
