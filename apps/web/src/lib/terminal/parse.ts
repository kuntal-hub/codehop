import type { Candidate, CommandDef, Group } from './types'

/*
 * Pure parsing and completion (no stores), so it can be unit tested.
 */

export interface Token {
  value: string
  start: number
  end: number
  quoted: boolean
}

export interface Tokenized {
  tokens: Token[]
  /** A quote was opened and not closed (the last token runs to the end). */
  open: boolean
}

/** Splits a command line into words. Supports "double" and 'single' quotes and \ escapes. */
export function tokenize(input: string): Tokenized {
  const tokens: Token[] = []
  let i = 0
  let open = false
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i] ?? '')) i++
    if (i >= input.length) break
    const start = i
    let value = ''
    let quoted = false
    while (i < input.length && !/\s/.test(input[i] ?? '')) {
      const ch = input[i] ?? ''
      if (ch === '"' || ch === "'") {
        quoted = true
        const close = closingQuote(input, i, ch)
        if (close < 0) {
          value += unescape(input.slice(i + 1), ch)
          i = input.length
          open = true
          break
        }
        value += unescape(input.slice(i + 1, close), ch)
        i = close + 1
      } else if (ch === '\\' && i + 1 < input.length) {
        value += input[i + 1] ?? ''
        i += 2
      } else {
        value += ch
        i++
      }
    }
    tokens.push({ value, start, end: i, quoted })
  }
  return { tokens, open }
}

/** Index of the quote closing the one at `open` (inside "…", \" doesn't close it), or -1. */
function closingQuote(input: string, open: number, quote: string): number {
  for (let j = open + 1; j < input.length; j++) {
    if (quote === '"' && input[j] === '\\') j++
    else if (input[j] === quote) return j
  }
  return -1
}

function unescape(s: string, quote: string): string {
  return quote === '"' ? s.replace(/\\(["\\])/g, '$1') : s
}

/** Quotes a word for the command line if it needs it. */
export function quote(word: string): string {
  if (word !== '' && !/[\s"'\\]/.test(word)) return word
  return `"${word.replace(/(["\\])/g, '\\$1')}"`
}

// ---------------------------------------------------------------------------
// Resolving a command
// ---------------------------------------------------------------------------

export interface Registry {
  commands: CommandDef[]
  groups: Group[]
}

interface NameEntry {
  words: string[]
  command: CommandDef
}

function names(reg: Registry): NameEntry[] {
  const out: NameEntry[] = []
  for (const command of reg.commands) {
    for (const name of [command.name, ...(command.aliases ?? [])]) {
      out.push({ words: name.split(' '), command })
    }
  }
  return out
}

export type Resolution =
  | { kind: 'command'; command: CommandDef; consumed: number; typedName: string }
  /** A group keyword with no (or an unknown) subcommand. */
  | { kind: 'group'; group: Group; unknown?: string }
  | { kind: 'unknown'; name: string }
  | { kind: 'empty' }

/** Finds the command a line starts with: the longest name (or alias) that matches. */
export function resolve(reg: Registry, words: string[]): Resolution {
  if (words.length === 0) return { kind: 'empty' }
  const lower = words.map((w) => w.toLowerCase())
  let best: NameEntry | null = null
  for (const entry of names(reg)) {
    if (entry.words.length > lower.length) continue
    if (!entry.words.every((w, i) => w === lower[i])) continue
    if (!best || entry.words.length > best.words.length) best = entry
  }
  const group = reg.groups.find((g) => g.keyword === lower[0])
  // `tab foo`: the group keyword matched, but `foo` isn't one of its subcommands.
  if (group && (!best || best.words.length === 1)) {
    if (lower.length === 1 && group.defaultCommand !== undefined) {
      const command = reg.commands.find((c) => c.name === group.defaultCommand)
      if (command) return { kind: 'command', command, consumed: 1, typedName: words[0] ?? '' }
    }
    if (!best || best.words[0] !== group.keyword) {
      return lower.length === 1
        ? { kind: 'group', group }
        : { kind: 'group', group, unknown: words[1] ?? '' }
    }
  }
  if (!best) return { kind: 'unknown', name: words[0] ?? '' }
  return {
    kind: 'command',
    command: best.command,
    consumed: best.words.length,
    typedName: words.slice(0, best.words.length).join(' '),
  }
}

// ---------------------------------------------------------------------------
// Arguments and flags
// ---------------------------------------------------------------------------

export interface ParsedArgs {
  args: string[]
  flags: Record<string, string | true>
}

export class ArgError extends Error {}

/** Splits the words after a command into positionals and flags, and checks the count. */
export function parseArgs(command: CommandDef, words: string[]): ParsedArgs {
  const args: string[] = []
  const flags: Record<string, string | true> = {}
  const specs = command.flags ?? []
  let onlyPositional = command.raw === true
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (onlyPositional || !word.startsWith('-') || word === '-' || /^-\d/.test(word)) {
      args.push(word)
      continue
    }
    if (word === '--') {
      onlyPositional = true
      continue
    }
    const long = word.startsWith('--')
    const [rawName = '', inline] = long ? word.slice(2).split(/=(.*)/s, 2) : [word.slice(1)]
    const spec = specs.find((f) => (long ? f.name === rawName : f.short === rawName))
    if (!spec) throw new ArgError(`unknown option '${word}'`)
    if (spec.value === undefined) {
      flags[spec.name] = true
      continue
    }
    const value = inline ?? words[++i]
    if (value === undefined) throw new ArgError(`option '--${spec.name}' needs a ${spec.value}`)
    flags[spec.name] = value
  }

  const specArgs = command.args ?? []
  const required = specArgs.filter((a) => a.optional !== true && a.rest !== true).length
  const restRequired = specArgs.some((a) => a.rest === true && a.optional !== true)
  const hasRest = specArgs.some((a) => a.rest === true)
  const min = required + (restRequired ? 1 : 0)
  if (args.length < min) {
    const missing = specArgs[args.length]
    throw new ArgError(`missing ${missing ? `<${missing.name}>` : 'argument'}`)
  }
  if (!hasRest && args.length > specArgs.length) {
    throw new ArgError(`unexpected argument '${args[specArgs.length] ?? ''}'`)
  }
  return { args, flags }
}

/** `tab new [name] [--lang <language>]` */
export function usageLine(command: CommandDef): string {
  if (command.usage !== undefined) return `${command.name} ${command.usage}`.trim()
  const parts = [command.name]
  for (const a of command.args ?? []) {
    const name = a.rest === true ? `${a.name}...` : a.name
    parts.push(a.optional === true ? `[${name}]` : `<${name}>`)
  }
  for (const f of command.flags ?? []) {
    parts.push(`[--${f.name}${f.value !== undefined ? ` <${f.value}>` : ''}]`)
  }
  return parts.join(' ')
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/** Edit distance where swapping two neighbouring letters counts as one typo, for "did you mean". */
export function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  const at = (i: number, j: number) => d[i]?.[j] ?? 0
  for (let i = 1; i <= a.length; i++) {
    const row = d[i] ?? []
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, at(i - 2, j - 2) + 1)
      }
      row[j] = best
    }
  }
  return at(a.length, b.length)
}

/** Up to `max` words close to `word` (typos, or a prefix). */
export function closest(word: string, options: string[], max = 3): string[] {
  const w = word.toLowerCase()
  return [...new Set(options)]
    .map((o) => ({ o, d: o.startsWith(w) ? 0.5 : distance(w, o) }))
    .filter(({ d }) => d <= Math.max(1, Math.min(2, Math.floor(w.length / 3))))
    .sort((a, b) => a.d - b.d || a.o.localeCompare(b.o))
    .slice(0, max)
    .map(({ o }) => o)
}

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

export interface Completion {
  /** The part of the input the chosen candidate replaces. */
  from: number
  to: number
  candidates: Candidate[]
}

function matchPrefix(candidates: Candidate[], prefix: string): Candidate[] {
  const p = prefix.toLowerCase()
  const seen = new Set<string>()
  const unique = candidates.filter((c) => !seen.has(c.value) && seen.add(c.value))
  const starts = unique.filter((c) => c.value.toLowerCase().startsWith(p))
  if (starts.length > 0 || p === '') return starts
  // Nothing starts with it: fall back to "contains" (handy for tab names).
  return unique.filter((c) => c.value.toLowerCase().includes(p))
}

/** Candidates for the word being typed at the end of `input`. */
export function complete(reg: Registry, input: string): Completion {
  const { tokens, open } = tokenize(input)
  const endsWithSpace = !open && /\s$/.test(input)
  const done = endsWithSpace ? tokens : tokens.slice(0, -1)
  const current = endsWithSpace ? null : (tokens.at(-1) ?? null)
  const prefix = current?.value ?? ''
  const from = current?.start ?? input.length
  const result = (candidates: Candidate[]): Completion => ({
    from,
    to: input.length,
    candidates: matchPrefix(candidates, prefix),
  })
  const doneWords = done.map((t) => t.value.toLowerCase())

  // Still typing the command name: next words of every name that matches so far.
  const nameCandidates: Candidate[] = []
  for (const entry of names(reg)) {
    if (entry.words.length <= doneWords.length) continue
    if (!doneWords.every((w, i) => entry.words[i] === w)) continue
    const next = entry.words[doneWords.length] ?? ''
    const full = entry.words.length === doneWords.length + 1
    nameCandidates.push({ value: next, hint: full ? entry.command.summary : '' })
  }
  for (const g of reg.groups) {
    if (doneWords.length === 0 && g.keyword !== undefined) {
      nameCandidates.push({ value: g.keyword, hint: `${g.title} commands` })
    }
  }
  // In the middle of a longer name (`tab ` → new, open, …): offer its next words.
  if (nameCandidates.length > 0) return result(dedupeHints(nameCandidates))
  const resolution = resolve(
    reg,
    done.map((t) => t.value),
  )
  if (resolution.kind !== 'command') return result([])

  const { command, consumed } = resolution
  const argWords = done.slice(consumed).map((t) => t.value)
  if (command.raw === true) {
    const spec = command.args?.[0]
    return result(spec?.complete ? spec.complete(prefix, argWords) : [])
  }

  // A flag's value?
  const flags = command.flags ?? []
  const last = argWords.at(-1)
  if (last?.startsWith('-') === true) {
    const name = last.replace(/^--?/, '')
    const spec = flags.find((f) => f.name === name || f.short === name)
    if (spec?.value !== undefined) return result(spec.complete ? spec.complete(prefix, []) : [])
  }
  if (prefix.startsWith('-')) {
    return result(
      flags.map((f) => ({
        value: `--${f.name}`,
        hint: f.summary,
      })),
    )
  }

  const positional: string[] = []
  for (let i = 0; i < argWords.length; i++) {
    const w = argWords[i] ?? ''
    if (w.startsWith('-') && w !== '-') {
      const spec = flags.find((f) => f.name === w.replace(/^--?/, '') || f.short === w.slice(1))
      if (spec?.value !== undefined && !w.includes('=')) i++
      continue
    }
    positional.push(w)
  }
  const specs = command.args ?? []
  const spec = specs[positional.length] ?? (specs.at(-1)?.rest === true ? specs.at(-1) : undefined)
  return result(spec?.complete ? spec.complete(prefix, positional) : [])
}

/** Same value twice (a name that is both a command and a group): keep the one with a hint. */
function dedupeHints(candidates: Candidate[]): Candidate[] {
  const byValue = new Map<string, Candidate>()
  for (const c of candidates) {
    const prev = byValue.get(c.value)
    if (!prev || (prev.hint === '' && c.hint !== '')) byValue.set(c.value, c)
  }
  return [...byValue.values()].sort((a, b) => a.value.localeCompare(b.value))
}

/** The longest text every candidate starts with (case-insensitive match, first candidate's case). */
export function commonPrefix(values: string[]): string {
  const first = values[0]
  if (first === undefined) return ''
  let n = first.length
  for (const v of values.slice(1)) {
    let i = 0
    while (i < n && i < v.length && v[i]?.toLowerCase() === first[i]?.toLowerCase()) i++
    n = i
  }
  return first.slice(0, n)
}
