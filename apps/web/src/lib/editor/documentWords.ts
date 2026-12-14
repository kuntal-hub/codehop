/** Most words offered from one document, so a huge paste can't stall the suggestion list. */
export const MAX_DOCUMENT_WORDS = 3000
const MIN_WORD_LENGTH = 3

/**
 * Distinct identifiers in `text`, for "words in this file" suggestions. Leaves out `current` (the
 * word being typed) when that is its only occurrence, and anything in `skip` (keywords already
 * offered).
 */
export function documentWords(
  text: string,
  pattern: RegExp,
  current: string,
  skip: ReadonlySet<string>,
): string[] {
  const counts = new Map<string, number>()
  const re = new RegExp(pattern.source, 'g')
  for (const match of text.matchAll(re)) {
    const word = match[0]
    if (word.length < MIN_WORD_LENGTH || skip.has(word)) continue
    const seen = counts.get(word)
    if (seen === undefined && counts.size >= MAX_DOCUMENT_WORDS) continue
    counts.set(word, (seen ?? 0) + 1)
  }
  if (counts.get(current) === 1) counts.delete(current)
  return [...counts.keys()]
}
