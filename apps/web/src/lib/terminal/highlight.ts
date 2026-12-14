import { resolve, tokenize, type Registry } from './parse'
import type { Tone } from './types'

export interface Part {
  text: string
  tone?: Tone
}

/** Whether some command name or alias starts with these words (a name still being typed). */
function startsAName(reg: Registry, typed: string): boolean {
  const t = typed.toLowerCase()
  return (
    reg.commands.some((c) => [c.name, ...(c.aliases ?? [])].some((n) => n.startsWith(t))) ||
    reg.groups.some((g) => g.keyword?.startsWith(t) === true)
  )
}

/**
 * Colours a command line like a shell with syntax highlighting (fish, zsh): command words, flags,
 * quoted text, and unknown commands in red. While typing (`live`), a half-typed name isn't red.
 */
export function highlightInput(reg: Registry, text: string, live: boolean): Part[] {
  const { tokens } = tokenize(text)
  const words = tokens.map((t) => t.value)
  const found = resolve(reg, words)
  // The last word is still being typed (no space after it yet).
  const typing = live && !/\s$/.test(text)
  let nameCount = 0
  let badAt = -1
  let raw = false
  if (found.kind === 'command') {
    nameCount = found.consumed
    raw = found.command.raw === true
  } else if (found.kind === 'group') {
    nameCount = 1
    if (found.unknown !== undefined) {
      // `room in` while typing `room info` isn't a mistake yet.
      const partial = typing && tokens.length === 2 && startsAName(reg, words.join(' '))
      if (!partial) badAt = 1
    }
  } else if (found.kind === 'unknown') {
    const partial = typing && tokens.length === 1 && startsAName(reg, words[0] ?? '')
    if (!partial) badAt = 0
  }
  const parts: Part[] = []
  let at = 0
  tokens.forEach((t, i) => {
    if (t.start > at) parts.push({ text: text.slice(at, t.start) })
    const slice = text.slice(t.start, t.end)
    let tone: Tone | undefined
    if (i === badAt) tone = 'red'
    else if (i < nameCount) tone = 'cyan'
    else if (raw) tone = undefined
    else if (t.quoted) tone = 'string'
    else if (/^--?[a-z]/i.test(t.value)) tone = 'magenta'
    parts.push(tone ? { text: slice, tone } : { text: slice })
    at = t.end
  })
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}
