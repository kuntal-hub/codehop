import { chatMarkdown, tabFileNames, type RoomExport } from '@codeshare/shared'

/** Builds the zip export: one file per tab plus `chat.md`. `fflate` loads on first use. */
export async function buildZip(data: RoomExport): Promise<Uint8Array> {
  const { zipSync, strToU8 } = await import('fflate')
  const names = tabFileNames(data.tabs)
  const files: Record<string, Uint8Array> = { 'chat.md': strToU8(chatMarkdown(data)) }
  data.tabs.forEach((tab, i) => {
    files[names[i] ?? `tab-${String(i + 1)}.txt`] = strToU8(tab.content)
  })
  return zipSync(files)
}
