import { replyNumbers } from '@/lib/chat/replyNumbers'
import { copyWithToast } from '@/lib/clipboard'
import { useChat } from '@/store/chat'
import {
  addSession,
  orderedSessions,
  removeSession,
  setActiveSession,
  useTerminal,
  type TermColor,
} from '@/store/terminal'
import { shell } from '@/store/ui'
import { isSolo } from '@/store/workspace'
import { abortJob } from './jobs'
import { printerFor } from './print'
import type { Cell, Line, PromptInfo, Seg } from './types'

/*
 * Terminal session actions shared by the panel's buttons, its menus and the `terminal` commands.
 */

const welcomed = new Set<string>()

/** The greeting at the top of a session (once per session per page). */
export function welcome(id: string): void {
  if (welcomed.has(id)) return
  welcomed.add(id)
  const print = printerFor(id)
  print.line(
    { text: 'Codehop terminal', tone: 'bold' },
    {
      text: isSolo()
        ? ' · drive your tabs from the keyboard'
        : ' · drive the room from the keyboard',
      tone: 'muted',
    },
  )
  print.line(
    { text: 'Type ', tone: 'muted' },
    { text: 'help', run: 'help' },
    { text: ' to see every command. ', tone: 'muted' },
    { text: 'Tab', tone: 'cyan' },
    { text: ' completes, ', tone: 'muted' },
    { text: '↑ ↓', tone: 'cyan' },
    { text: ' browse history, ', tone: 'muted' },
    { text: 'Ctrl+C', tone: 'cyan' },
    { text: ' cancels.', tone: 'muted' },
  )
}

/** Makes sure there is a session to show (the first open, or after the last one was closed). */
export function ensureTerminal(): void {
  const st = useTerminal.getState()
  if (Object.keys(st.sessions).length === 0) {
    newTerminal()
    return
  }
  if (st.activeId === null) {
    const first = orderedSessions(st)[0]
    if (first) setActiveSession(first.id)
  }
}

export interface NewTerminal {
  name?: string
  color?: TermColor
  icon?: string
}

/** Opens a session in its own tab, or (`split`) next to the active one. Null at the limit. */
export function newTerminal(label: NewTerminal = {}, split = false): string | null {
  const id = addSession(label, split)
  if (id !== null) welcome(id)
  return id
}

/** Stops whatever the session runs and closes it. Closing the last one hides the panel. */
export function killTerminal(id: string): void {
  abortJob(id)
  removeSession(id)
  welcomed.delete(id)
  if (Object.keys(useTerminal.getState().sessions).length === 0) shell.toggleTerminal(false)
}

export function killOtherTerminals(keepId: string): number {
  const others = orderedSessions().filter((s) => s.id !== keepId)
  for (const s of others) killTerminal(s.id)
  return others.length
}

export function killAllTerminals(): void {
  for (const s of orderedSessions()) killTerminal(s.id)
}

/** Alt+] / Alt+[: the next or previous session, wrapping around. */
export function cycleTerminal(dir: 1 | -1): void {
  const all = orderedSessions()
  const i = all.findIndex((s) => s.id === useTerminal.getState().activeId)
  const next = all[(i + dir + all.length) % all.length]
  if (next) setActiveSession(next.id)
}

// ---------------------------------------------------------------------------
// Output as plain text (find, copy, save)
// ---------------------------------------------------------------------------

/** A reply number as shown in front of a message: 4 columns, blank if it can't be replied to. */
export function replyLabel(n: number | undefined): string {
  return n === undefined ? '    ' : `${String(n).padStart(3)} `
}

function segText(seg: Seg): string {
  if (typeof seg === 'string') return seg
  if (seg.replyTo === undefined) return seg.text
  const { messages, clearedAt } = useChat.getState()
  return replyLabel(replyNumbers(messages, clearedAt).numberOf.get(seg.replyTo))
}

function cellText(cell: Cell): string {
  return Array.isArray(cell) ? cell.map(segText).join('') : segText(cell)
}

export function promptText(p: PromptInfo): string {
  return `${p.user}@${p.room} ~${p.tab !== null ? `/${p.tab}` : ''} ${p.host ? '#' : '$'} `
}

/** One output line as plain text; a table or code block gives several lines. */
export function lineText(line: Line): string {
  switch (line.kind) {
    case 'echo':
      return promptText(line.prompt) + line.input + (line.interrupted === true ? '^C' : '')
    case 'text':
      return line.segs.map(segText).join('')
    case 'table': {
      const rows = [...(line.head ? [line.head] : []), ...line.rows.map((r) => r.map(cellText))]
      const widths: number[] = []
      for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, c.length)))
      return rows
        .map((r) =>
          r
            .map((c, i) => c.padEnd(widths[i] ?? 0))
            .join('  ')
            .trimEnd(),
        )
        .join('\n')
    }
    case 'code':
      return line.code
        .split('\n')
        .map((l, i) => `${String(line.firstLine + i).padStart(4)}  ${l}`)
        .join('\n')
  }
}

export function outputText(id: string): string {
  return (useTerminal.getState().sessions[id]?.lines ?? []).map(lineText).join('\n')
}

export function copyOutput(id: string): void {
  void copyWithToast(outputText(id), 'Terminal output copied')
}

/** Downloads the session's output as a text file named after it. */
export function saveOutput(id: string): string {
  const session = useTerminal.getState().sessions[id]
  const base = (session?.name ?? 'terminal')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  const name = `${base || 'terminal'}.txt`
  const url = URL.createObjectURL(new Blob([outputText(id)], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
  return name
}
