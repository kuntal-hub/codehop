/*
 * The Markdown parser recurses once per nesting level, so a document anyone in the room can write
 * (`>>>>…`, `- - - …`, a staircase of indented list items, ten thousand `*`) can overflow the stack
 * or freeze the page for seconds on every keystroke. The preview checks the text first, cheaply,
 * and shows a hint instead of parsing such a document.
 */

/** Larger documents are not previewed (tabs hold up to 1 MB). */
export const MAX_PREVIEW_CHARS = 200_000
/** Deeper nesting than any real document uses. */
const MAX_DEPTH = 50
/** Longer runs of one emphasis character than any divider line uses. */
const MAX_EMPHASIS_RUN = 256

const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/

/** How deeply a line's leading quotes, list markers and indentation nest it. */
function lineDepth(line: string): number {
  let depth = 0
  let indent = 0
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === ' ') {
      indent += 1
      i += 1
    } else if (ch === '\t') {
      indent += 4
      i += 1
    } else if (ch === '>') {
      depth += 1
      i += 1
    } else {
      const marker = LIST_MARKER.exec(line.slice(i, i + 11))
      if (!marker) break
      depth += 1
      i += marker[0].length
    }
    if (depth + Math.floor(indent / 2) > MAX_DEPTH) return Infinity
  }
  return depth + Math.floor(indent / 2)
}

function hasHugeEmphasisRun(text: string): boolean {
  const run = new RegExp(`[*_~]{${String(MAX_EMPHASIS_RUN + 1)}}`)
  return run.test(text)
}

/** Why the preview must not parse `text`, or null when it can. */
export function previewBlocker(text: string): 'too-large' | 'too-deep' | null {
  if (text.length > MAX_PREVIEW_CHARS) return 'too-large'
  if (hasHugeEmphasisRun(text)) return 'too-deep'
  for (const line of text.split('\n')) {
    if (lineDepth(line) > MAX_DEPTH) return 'too-deep'
  }
  return null
}
