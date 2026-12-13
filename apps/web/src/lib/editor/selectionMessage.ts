import type { TabMeta } from '@codeshare/shared'

/** Longest fence of backticks inside `code`, so our fence can be one longer. */
function fenceFor(code: string): string {
  let longest = 0
  for (const run of code.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** Builds the chat message for a selection: a fenced block tagged with the tab's language. */
export function selectionMessage(code: string, tab: TabMeta): string {
  const fence = fenceFor(code)
  const lang = tab.language === 'plaintext' ? '' : tab.language
  return `${fence}${lang}\n${code.replace(/\n$/, '')}\n${fence}`
}
