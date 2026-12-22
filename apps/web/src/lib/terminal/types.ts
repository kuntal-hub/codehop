/*
 * The in-app terminal: a command line for driving the room (tabs, chat, people, settings). It runs
 * no code; every command calls the same actions as the rest of the UI.
 */

/** Colours follow VS Code's terminal ANSI palette (see index.css). */
export type Tone =
  'muted' | 'bold' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'string'

export interface Span {
  text: string
  tone?: Tone
  /** Clicking runs this command line (shown as a link). */
  run?: string
  /** Clicking puts this text in the prompt, ready to complete. */
  fill?: string
  /** Clicking calls this (shown as a link). */
  action?: () => void
  title?: string
  /**
   * Shows the number that replies to this message (its id) instead of `text`. It is looked up when
   * drawn, since numbers count back from the newest message.
   */
  replyTo?: string
}

export type Seg = string | Span

/** A table cell: one segment, or several shown side by side. */
export type Cell = Seg | Seg[]

export type CommandStatus = 'running' | 'ok' | 'error' | 'cancelled'

export interface PromptInfo {
  user: string
  room: string
  /** The active tab, shown like a working directory. */
  tab: string | null
  host: boolean
}

export type Line =
  /** `chat`: the id of the chat message it shows, so clearing the chat can remove it. */
  | { id: number; kind: 'text'; segs: Seg[]; chat?: string }
  /** A command as it was typed, with a VS Code-style success/failure mark. */
  | {
      id: number
      kind: 'echo'
      prompt: PromptInfo
      input: string
      status: CommandStatus
      /** Ctrl+C on a line that was never run (shown as `^C`). */
      interrupted?: boolean
    }
  | { id: number; kind: 'table'; head?: string[]; rows: Cell[][] }
  | { id: number; kind: 'code'; code: string; language: string; firstLine: number }

/** A completion candidate. `hint` is shown next to it in the list. */
export interface Candidate {
  value: string
  hint?: string
}

export type Completer = (prefix: string, args: string[]) => Candidate[]

export interface ArgSpec {
  name: string
  optional?: boolean
  /** Takes every remaining word (e.g. a message). */
  rest?: boolean
  complete?: Completer
}

export interface FlagSpec {
  /** Long name without dashes, e.g. `lang` for `--lang`. */
  name: string
  short?: string
  /** Name of the value it takes; boolean flag when absent. */
  value?: string
  summary: string
  complete?: Completer
}

export interface Printer {
  line: (...segs: Seg[]) => void
  blank: () => void
  /** A line showing chat message `messageId`. */
  chat: (messageId: string, ...segs: Seg[]) => void
  error: (message: string, hint?: Seg[]) => void
  success: (message: string) => void
  warn: (message: string) => void
  table: (rows: Cell[][], head?: string[]) => void
  code: (code: string, language: string, firstLine?: number) => void
}

export interface Ctx {
  /** Positional arguments. */
  args: string[]
  flags: Record<string, string | true>
  /** Everything typed after the command name, as typed (for messages). */
  rest: string
  print: Printer
  /** The terminal session running the command. */
  session: string
  /** Asks a yes/no question in the terminal. Resolves false on Ctrl+C or "no". */
  confirm: (question: Seg[]) => Promise<boolean>
  /** Aborted when the user presses Ctrl+C (for long-running commands). */
  signal: AbortSignal
  navigate: (to: string) => void
}

export type GroupId = 'general' | 'tabs' | 'chat' | 'people' | 'room' | 'view' | 'terminal'

export interface Group {
  id: GroupId
  title: string
  /** First word of the group's commands (`tab new`), if they share one. */
  keyword?: string
  /** What the bare keyword runs, e.g. `tab` → `tab list`. */
  defaultCommand?: string
}

export interface CommandDef {
  /** Full name; several words for a subcommand (`tab new`). */
  name: string
  aliases?: string[]
  group: GroupId
  summary: string
  /** Overrides the usage line built from `args`. */
  usage?: string
  args?: ArgSpec[]
  flags?: FlagSpec[]
  /** Arguments are taken as typed: no flags, no quote handling (`say`, `echo`). */
  raw?: boolean
  hostOnly?: boolean
  /** Needs a room (chat, people, room settings, locks): refused, and not listed, in solo mode. */
  roomOnly?: boolean
  details?: string[]
  examples?: string[]
  run: (ctx: Ctx) => void | Promise<void>
}

/** A mistake the user can fix: printed in red, the command is marked as failed. */
export class CommandError extends Error {
  constructor(
    message: string,
    readonly hint?: Seg[],
  ) {
    super(message)
  }
}
