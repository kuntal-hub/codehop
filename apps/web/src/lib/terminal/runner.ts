import { formatRoomCode } from '@codehop/shared'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import {
  appendLines,
  pushHistory,
  setEchoStatus,
  setSessionBusy,
  setSessionQuestion,
  useTerminal,
} from '@/store/terminal'
import { isSolo } from '@/store/workspace'
import { REGISTRY, currentRegistry, groupHelp, isRoomOnlyGroup } from './commands'
import { abortJob, endJob, giveAnswer, giveLiveInput, setAnswer, startJob } from './jobs'
import { ArgError, closest, parseArgs, resolve, tokenize, usageLine } from './parse'
import { printerFor } from './print'
import {
  CommandError,
  type CommandStatus,
  type Ctx,
  type Printer,
  type PromptInfo,
  type Seg,
} from './types'

/*
 * Runs one command line in a session: echoes it, resolves the command, parses its arguments, runs
 * it and marks the line as succeeded, failed or cancelled. Each session runs one command at a time.
 */

/** What a room-only command says in solo mode (after `<command>: `). */
const NEEDS_ROOM = "needs a room (you're in solo mode)"

export function promptInfo(): PromptInfo {
  const info = useRoom.getState().info
  const { tabs, activeId } = useTabs.getState()
  return {
    user: usePrefs.getState().displayName ?? 'you',
    room: isSolo() ? 'solo' : info ? formatRoomCode(info.code) : 'codehop',
    tab: tabs.find((t) => t.id === activeId)?.title ?? null,
    host: info?.viewerRole === 'host',
  }
}

function confirm(sessionId: string, question: Seg[], signal: AbortSignal): Promise<boolean> {
  const print = printerFor(sessionId)
  return new Promise((resolvePromise) => {
    const finish = (yes: boolean, typed: string) => {
      setAnswer(sessionId, null)
      signal.removeEventListener('abort', onAbort)
      setSessionQuestion(sessionId, null)
      print.line(...question, { text: ' [y/N] ', tone: 'muted' }, typed)
      resolvePromise(yes)
    }
    const onAbort = () => {
      finish(false, '^C')
    }
    signal.addEventListener('abort', onAbort)
    setAnswer(sessionId, (yes) => {
      finish(yes, yes ? 'y' : 'n')
    })
    setSessionQuestion(sessionId, question)
  })
}

/** The answer typed at a session's yes/no question. */
export function answerQuestion(sessionId: string, text: string): void {
  giveAnswer(sessionId, /^\s*y(es)?\s*$/i.test(text))
}

/** A line typed while the running command reads input (the live chat). */
export function sendLiveInput(sessionId: string, line: string): void {
  giveLiveInput(sessionId, line)
}

/** Ctrl+C: stops the session's running command. */
export function interrupt(sessionId: string): void {
  abortJob(sessionId)
}

/** `!!` and `!n` repeat a command from the history, as in bash. */
function expandHistory(input: string): string | null {
  const { history } = useTerminal.getState()
  if (input === '!!') return history.at(-1) ?? null
  const n = /^!(\d+)$/.exec(input)
  if (n) return history[Number(n[1]) - 1] ?? null
  return input
}

export async function runLine(
  sessionId: string,
  raw: string,
  navigate: (to: string) => void,
): Promise<void> {
  const session = useTerminal.getState().sessions[sessionId]
  if (!session || session.busy) return
  const print = printerFor(sessionId)
  const expanded = expandHistory(raw.trim())
  const input = expanded ?? raw.trim()
  const echoId = appendLines(sessionId, [
    { kind: 'echo', prompt: promptInfo(), input: raw, status: 'running' },
  ])
  if (input === '') {
    setEchoStatus(sessionId, echoId, 'ok')
    return
  }
  if (expanded === null) {
    print.error(`${raw.trim()}: event not found`)
    setEchoStatus(sessionId, echoId, 'error')
    return
  }
  if (expanded !== raw.trim()) print.line({ text: expanded, tone: 'muted' })
  pushHistory(input)

  const job = startJob(sessionId)
  setSessionBusy(sessionId, true)
  let status: CommandStatus = 'ok'
  try {
    status = await execute(sessionId, print, input, job.signal, navigate)
  } finally {
    endJob(sessionId, job)
    setSessionBusy(sessionId, false)
    setEchoStatus(sessionId, echoId, status)
  }
}

async function execute(
  sessionId: string,
  print: Printer,
  input: string,
  signal: AbortSignal,
  navigate: (to: string) => void,
): Promise<CommandStatus> {
  const { tokens, open } = tokenize(input)
  const words = tokens.map((t) => t.value)
  const found = resolve(REGISTRY, words)

  // A message is taken as typed: the apostrophe in `say I'm here` isn't an open quote.
  if (open && !(found.kind === 'command' && found.command.raw === true)) {
    print.error('codehop: unclosed quote', [
      { text: 'Close the quote, or put a \\ before it.', tone: 'muted' },
    ])
    return 'error'
  }
  if (found.kind === 'empty') return 'ok'
  if (found.kind === 'unknown') {
    const offered = currentRegistry()
    const all = offered.commands.flatMap((c) => [c.name, ...(c.aliases ?? [])])
    const firstWords = [
      ...all.map((n) => n.split(' ')[0] ?? ''),
      ...offered.groups.flatMap((g) => (g.keyword !== undefined ? [g.keyword] : [])),
    ]
    print.error(`codehop: command not found: ${found.name}`, didYouMean(found.name, firstWords))
    return 'error'
  }
  if (found.kind === 'group') {
    if (isSolo() && isRoomOnlyGroup(found.group.id)) {
      print.error(`${found.group.keyword ?? found.group.id}: ${NEEDS_ROOM}`)
      return 'error'
    }
    if (found.unknown === undefined) {
      groupHelp(print, found.group.id)
      return 'ok'
    }
    const keyword = found.group.keyword ?? ''
    const subs = currentRegistry()
      .commands.filter((c) => c.name.startsWith(`${keyword} `))
      .map((c) => c.name.split(' ')[1] ?? '')
    print.error(
      `${keyword}: unknown command '${found.unknown}'`,
      didYouMean(found.unknown, subs, `${keyword} `, `help ${keyword}`),
    )
    return 'error'
  }

  const { command, consumed, typedName } = found
  if (command.roomOnly === true && isSolo()) {
    print.error(`${typedName}: ${NEEDS_ROOM}`)
    return 'error'
  }
  if (command.hostOnly === true && useRoom.getState().info?.viewerRole !== 'host') {
    print.error(`${typedName}: only the host can do this`)
    return 'error'
  }
  let parsed
  try {
    parsed = parseArgs(command, words.slice(consumed))
  } catch (err) {
    if (!(err instanceof ArgError)) throw err
    print.error(`${typedName}: ${err.message}`, [
      { text: 'usage: ', tone: 'muted' },
      { text: usageLine(command), fill: `${command.name} ` },
      { text: '   see ', tone: 'muted' },
      { text: `help ${command.name}`, run: `help ${command.name}` },
    ])
    return 'error'
  }
  const lastName = tokens[consumed - 1]
  const rest = lastName ? input.slice(lastName.end).replace(/^\s/, '') : ''

  const ctx: Ctx = {
    ...parsed,
    rest,
    print,
    session: sessionId,
    confirm: (question) => confirm(sessionId, question, signal),
    signal,
    navigate,
  }
  try {
    await command.run(ctx)
    return signal.aborted ? 'cancelled' : 'ok'
  } catch (err) {
    if (signal.aborted) return 'cancelled'
    if (err instanceof CommandError) {
      print.error(`${typedName}: ${err.message}`, err.hint)
      return 'error'
    }
    print.error(
      `${typedName}: something went wrong (${err instanceof Error ? err.message : String(err)})`,
    )
    return 'error'
  }
}

function didYouMean(word: string, options: string[], prefix = '', fallback = 'help'): Seg[] {
  const close = closest(word, options)
  if (close.length === 0) {
    return [
      { text: 'Run ', tone: 'muted' },
      { text: fallback, run: fallback },
      { text: ' to see what you can type.', tone: 'muted' },
    ]
  }
  const segs: Seg[] = [{ text: 'Did you mean ', tone: 'muted' }]
  close.forEach((c, i) => {
    if (i > 0) segs.push({ text: i === close.length - 1 ? ' or ' : ', ', tone: 'muted' })
    segs.push({ text: `${prefix}${c}`, fill: `${prefix}${c} ` })
  })
  segs.push({ text: '?', tone: 'muted' })
  return segs
}
