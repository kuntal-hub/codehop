const encoder = new TextEncoder()

/** Size of a string in UTF-8 bytes (what limits such as "100 KB per message" refer to). */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length
}

const EXCERPT_MAX_CHARS = 140

/**
 * A one-line preview of a chat message, for reply quotes: code blocks become their first line of
 * code (or "Code"), Markdown marks are dropped and whitespace is collapsed.
 */
export function messageExcerpt(text: string, max = EXCERPT_MAX_CHARS): string {
  const isFence = (line: string) => /^\s*(`{3,}|~{3,})/.test(line)
  const lines = text.split('\n')
  const fenceAt = lines.findIndex(isFence)
  // The prose before the first code block; if there is none, the block's first line of code.
  let line = lines
    .slice(0, fenceAt < 0 ? lines.length : fenceAt)
    .join(' ')
    .trim()
  if (line === '' && fenceAt >= 0) {
    line = lines.slice(fenceAt + 1).find((l) => l.trim() !== '' && !isFence(l)) ?? 'Code'
  }
  const plain = line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images → their text
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(plain)
  if (chars.length <= max) return plain
  const cut = chars.slice(0, max - 1).join('')
  return `${cut.trimEnd()}…`
}
