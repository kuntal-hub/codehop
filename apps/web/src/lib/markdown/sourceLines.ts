import type { Element, Root, RootContent } from 'hast'

/** Blocks the preview can scroll to (each gets `data-line`, its first source line). */
const BLOCKS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'blockquote',
  'pre',
  'table',
  'tr',
  'hr',
])

function mark(node: Root | RootContent): void {
  if (node.type !== 'root' && node.type !== 'element') return
  if (node.type === 'element') {
    const el: Element = node
    const line = el.position?.start.line
    if (BLOCKS.has(el.tagName) && line !== undefined) el.properties.dataLine = line
  }
  for (const child of node.children) mark(child)
}

/** Rehype plugin: marks block elements with the Markdown line they start on (for scroll sync). */
export function rehypeSourceLines(): (tree: Root) => void {
  return mark
}

/** Index of the last block starting at or above `line` (`lines` ascending); 0 when none. */
export function blockIndexForLine(lines: number[], line: number): number {
  let found = 0
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i] ?? 0) <= line) found = i
    else break
  }
  return found
}
