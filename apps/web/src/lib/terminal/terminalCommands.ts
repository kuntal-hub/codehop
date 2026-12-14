import {
  FONT_SIZE,
  MAX_SESSIONS,
  MAX_SPLIT,
  TERM_COLORS,
  TERM_ICONS,
  groupOf,
  joinSession,
  markSeen,
  openFind,
  orderedSessions,
  setActiveSession,
  setFontSize,
  unsplitSession,
  updateSession,
  useTerminal,
  type Session,
  type TermColor,
} from '@/store/terminal'
import { quote } from './parse'
import {
  copyOutput,
  killAllTerminals,
  killOtherTerminals,
  killTerminal,
  newTerminal,
  saveOutput,
} from './sessions'
import { CommandError, type CommandDef, type Completer, type Seg, type Tone } from './types'

/*
 * `terminal …`: open, label, split, switch and close terminal sessions from the prompt.
 */

const muted = (text: string): Seg => ({ text, tone: 'muted' })
const cmd = (line: string, label = line): Seg => ({ text: label, run: line })

/** The tone a session's colour is drawn in. */
export const COLOR_TONE: Record<TermColor, Tone | undefined> = {
  default: undefined,
  red: 'red',
  green: 'green',
  yellow: 'yellow',
  blue: 'blue',
  magenta: 'magenta',
  cyan: 'cyan',
}

const MAX_NAME = 40

function cleanName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name === '') throw new CommandError('a terminal needs a name')
  if (name.length > MAX_NAME) {
    throw new CommandError(`a terminal name can be at most ${String(MAX_NAME)} characters`)
  }
  return name
}

function parseColor(word: string): TermColor {
  const c = word.toLowerCase() === 'none' ? 'default' : word.toLowerCase()
  if (!(TERM_COLORS as readonly string[]).includes(c)) {
    throw new CommandError(`unknown colour '${word}'`, [
      muted('Pick one of: '),
      TERM_COLORS.join(', '),
    ])
  }
  return c as TermColor
}

function parseIcon(word: string): string {
  const icon = word.toLowerCase().replace(/^codicon-/, '')
  if (!(TERM_ICONS as readonly string[]).includes(icon)) {
    throw new CommandError(`unknown icon '${word}'`, [
      muted('See them with '),
      cmd('terminal icon --list'),
    ])
  }
  return icon
}

/**
 * A session by reference: its number in `terminal list`, its name (any case), or the start of its
 * name. No reference (or `.`) means the one the command runs in.
 */
function findSession(ref: string | undefined, current: string): Session {
  const all = orderedSessions()
  if (ref === undefined || ref === '.' || ref === '') {
    const s = useTerminal.getState().sessions[current]
    if (!s) throw new CommandError('this terminal is gone')
    return s
  }
  const num = /^#?(\d+)$/.exec(ref)
  if (num) {
    const s = all[Number(num[1]) - 1]
    if (s) return s
  }
  const lower = ref.toLowerCase()
  const exact = all.filter((s) => s.name.toLowerCase() === lower)
  const matches =
    exact.length > 0 ? exact : all.filter((s) => s.name.toLowerCase().startsWith(lower))
  if (matches.length > 1) {
    throw new CommandError(`'${ref}' matches several terminals`, [
      muted('Use a number from '),
      cmd('terminal list'),
    ])
  }
  const s = matches[0]
  if (!s) {
    throw new CommandError(`no terminal named '${ref}'`, [
      muted('See them with '),
      cmd('terminal list'),
    ])
  }
  return s
}

const sessionCompleter: Completer = () =>
  orderedSessions().map((s, i) => ({ value: quote(s.name), hint: `#${String(i + 1)}` }))

const colorCompleter: Completer = () => TERM_COLORS.map((value) => ({ value }))
const iconCompleter: Completer = () => TERM_ICONS.map((value) => ({ value }))

function toneOf(s: Session): { tone?: Tone } {
  const tone = COLOR_TONE[s.color]
  return tone ? { tone } : {}
}

function limitError(): CommandError {
  return new CommandError(`you can have at most ${String(MAX_SESSIONS)} terminals`, [
    muted('Close one with '),
    cmd('terminal kill', 'terminal kill <name>'),
  ])
}

export const TERMINAL_COMMANDS: CommandDef[] = [
  {
    name: 'terminal list',
    aliases: ['terminals'],
    group: 'terminal',
    summary: 'List the open terminals',
    run: ({ print, session }) => {
      const all = orderedSessions()
      print.table(
        all.map((s, i) => {
          const g = groupOf(s.id)
          const split =
            g && g.panes.length > 1
              ? `split ${String(g.panes.indexOf(s.id) + 1)}/${String(g.panes.length)}`
              : ''
          return [
            s.id === session ? { text: '●', tone: 'green', title: 'This terminal' } : '',
            muted(String(i + 1)),
            {
              ...toneOf(s),
              text: s.name,
              action: () => {
                setActiveSession(s.id)
              },
              title: `Switch to ${s.name}`,
            },
            muted(s.icon),
            s.busy ? { text: 'running', tone: 'yellow' } : muted('idle'),
            muted(split),
          ]
        }),
        ['', '#', 'Name', 'Icon', 'State', ''],
      )
      print.line(
        muted(
          `${String(all.length)} of ${String(MAX_SESSIONS)} terminals · click a name to switch`,
        ),
      )
    },
  },
  {
    name: 'terminal new',
    aliases: ['newterm'],
    group: 'terminal',
    summary: 'Open a new terminal tab',
    args: [{ name: 'name', optional: true, rest: true }],
    flags: [
      {
        name: 'color',
        short: 'c',
        value: 'colour',
        summary: 'Tab colour',
        complete: colorCompleter,
      },
      { name: 'icon', short: 'i', value: 'icon', summary: 'Tab icon', complete: iconCompleter },
      { name: 'split', short: 's', summary: 'Open it next to this one' },
    ],
    examples: [
      'terminal new',
      'terminal new Chat watch -c cyan -i comment-discussion',
      'terminal new --split',
    ],
    run: ({ print, args, flags, session }) => {
      const label = {
        ...(args.length > 0 ? { name: cleanName(args.join(' ')) } : {}),
        ...(typeof flags.color === 'string' ? { color: parseColor(flags.color) } : {}),
        ...(typeof flags.icon === 'string' ? { icon: parseIcon(flags.icon) } : {}),
      }
      const id = newTerminal(label, flags.split === true)
      if (id === null) {
        if (flags.split === true && orderedSessions().length < MAX_SESSIONS) {
          throw new CommandError(`a split holds at most ${String(MAX_SPLIT)} terminals`)
        }
        throw limitError()
      }
      const s = useTerminal.getState().sessions[id]
      if (s) print.success(`Opened ${s.name}`)
      // The new terminal has the focus now; this reply isn't news in the one that ran it.
      markSeen(session)
    },
  },
  {
    name: 'terminal split',
    aliases: ['split'],
    group: 'terminal',
    summary: 'Open a terminal next to this one',
    args: [{ name: 'name', optional: true, rest: true }],
    run: ({ print, args, session }) => {
      const id = newTerminal(args.length > 0 ? { name: cleanName(args.join(' ')) } : {}, true)
      if (id === null) {
        if (orderedSessions().length >= MAX_SESSIONS) throw limitError()
        throw new CommandError(`a split holds at most ${String(MAX_SPLIT)} terminals`, [
          muted('Open a new tab with '),
          cmd('terminal new'),
        ])
      }
      print.success(`Split: ${useTerminal.getState().sessions[id]?.name ?? ''}`)
      markSeen(session)
    },
  },
  {
    name: 'terminal unsplit',
    aliases: ['unsplit'],
    group: 'terminal',
    summary: 'Move a terminal out of its split into its own tab',
    args: [{ name: 'terminal', optional: true, complete: sessionCompleter }],
    run: ({ print, args, session }) => {
      const s = findSession(args[0], session)
      if ((groupOf(s.id)?.panes.length ?? 0) < 2) throw new CommandError(`${s.name} isn't split`)
      unsplitSession(s.id)
      print.success(`${s.name} has its own tab now`)
    },
  },
  {
    name: 'terminal join',
    group: 'terminal',
    summary: 'Put a terminal next to another one',
    args: [
      { name: 'terminal', complete: sessionCompleter },
      { name: 'next-to', complete: sessionCompleter },
    ],
    examples: ['terminal join 2 1'],
    run: ({ print, args, session }) => {
      const s = findSession(args[0], session)
      const target = findSession(args[1], session)
      if (s.id === target.id) throw new CommandError("a terminal can't join itself")
      if (!joinSession(s.id, target.id)) {
        throw new CommandError(
          groupOf(target.id)?.panes.includes(s.id) === true
            ? `${s.name} is already next to ${target.name}`
            : `a split holds at most ${String(MAX_SPLIT)} terminals`,
        )
      }
      setActiveSession(s.id)
      print.success(`${s.name} is next to ${target.name}`)
    },
  },
  {
    name: 'terminal switch',
    aliases: ['term'],
    group: 'terminal',
    summary: 'Switch to another terminal',
    args: [{ name: 'terminal', complete: sessionCompleter }],
    examples: ['terminal switch 2', 'term chat'],
    run: ({ args, session }) => {
      setActiveSession(findSession(args[0], session).id)
    },
  },
  {
    name: 'terminal rename',
    group: 'terminal',
    summary: 'Rename this terminal (or another with --target)',
    args: [{ name: 'new-name', rest: true }],
    flags: [
      {
        name: 'target',
        short: 't',
        value: 'terminal',
        summary: 'The terminal to rename',
        complete: sessionCompleter,
      },
    ],
    examples: ['terminal rename Chat watch', 'terminal rename Admin -t 2'],
    run: ({ print, args, flags, session }) => {
      const s = findSession(typeof flags.target === 'string' ? flags.target : undefined, session)
      const name = cleanName(args.join(' '))
      updateSession(s.id, { name })
      print.success(`${s.name} → ${name}`)
    },
  },
  {
    name: 'terminal color',
    aliases: ['terminal colour'],
    group: 'terminal',
    summary: 'Colour this terminal’s tab',
    args: [
      { name: 'colour', complete: colorCompleter },
      { name: 'terminal', optional: true, complete: sessionCompleter },
    ],
    examples: ['terminal color cyan', 'terminal color none 2'],
    run: ({ print, args, session }) => {
      const color = parseColor(args[0] ?? '')
      const s = findSession(args[1], session)
      updateSession(s.id, { color })
      const tone = COLOR_TONE[color]
      print.success(`${s.name}: ${color}`)
      if (tone) print.line(muted('  '), { text: '■■■', tone })
    },
  },
  {
    name: 'terminal icon',
    group: 'terminal',
    summary: 'Change this terminal’s icon',
    usage: '<icon> [terminal] | --list',
    args: [
      { name: 'icon', optional: true, complete: iconCompleter },
      { name: 'terminal', optional: true, complete: sessionCompleter },
    ],
    flags: [{ name: 'list', short: 'l', summary: 'Show the icons you can use' }],
    examples: ['terminal icon rocket', 'terminal icon --list'],
    run: ({ print, args, flags, session }) => {
      if (flags.list === true || args[0] === undefined) {
        print.table(
          chunk([...TERM_ICONS], 4).map((row) =>
            row.map((icon) => ({ text: icon, fill: `terminal icon ${icon}` })),
          ),
        )
        print.line(muted('Click one to use it, or see them in the tab’s right-click menu.'))
        return
      }
      const icon = parseIcon(args[0])
      const s = findSession(args[1], session)
      updateSession(s.id, { icon })
      print.success(`${s.name}: ${icon}`)
    },
  },
  {
    name: 'terminal kill',
    aliases: ['terminal close', 'kill'],
    group: 'terminal',
    summary: 'Close a terminal (this one by default)',
    usage: '[terminal] [--others|--all] [-y]',
    args: [{ name: 'terminal', optional: true, complete: sessionCompleter }],
    flags: [
      { name: 'others', short: 'o', summary: 'Close every other terminal' },
      { name: 'all', short: 'a', summary: 'Close every terminal' },
      { name: 'yes', short: 'y', summary: 'Don’t ask first' },
    ],
    examples: ['kill', 'kill 2', 'terminal kill --others'],
    run: async ({ print, args, flags, session, confirm }) => {
      const all = orderedSessions()
      if (flags.all === true || flags.others === true) {
        const n = flags.all === true ? all.length : all.length - 1
        if (n === 0) {
          print.line(muted('No other terminals.'))
          return
        }
        if (
          flags.yes !== true &&
          !(await confirm([`Close ${String(n)} terminal${n === 1 ? '' : 's'}?`]))
        )
          return
        if (flags.all === true) {
          // Defer: this command's own session goes too.
          setTimeout(killAllTerminals, 0)
          return
        }
        killOtherTerminals(session)
        print.success(`Closed ${String(n)} terminal${n === 1 ? '' : 's'}`)
        return
      }
      const s = findSession(args[0], session)
      if (s.busy && s.id !== session && flags.yes !== true) {
        if (!(await confirm([`${s.name} is running a command. Close it?`]))) return
      }
      if (s.id === session) {
        setTimeout(() => {
          killTerminal(s.id)
        }, 0)
        return
      }
      killTerminal(s.id)
      print.success(`Closed ${s.name}`)
    },
  },
  {
    name: 'terminal copy',
    group: 'terminal',
    summary: 'Copy this terminal’s output',
    run: ({ session }) => {
      copyOutput(session)
    },
  },
  {
    name: 'terminal save',
    group: 'terminal',
    summary: 'Download this terminal’s output as a text file',
    run: ({ print, session }) => {
      print.success(`Saved ${saveOutput(session)}`)
    },
  },
  {
    name: 'terminal find',
    aliases: ['search'],
    group: 'terminal',
    summary: 'Search this terminal’s output (Ctrl+F)',
    args: [{ name: 'text', optional: true, rest: true }],
    run: ({ args, session }) => {
      openFind(session, args.join(' '))
    },
  },
  {
    name: 'terminal font',
    aliases: ['font'],
    group: 'terminal',
    summary: 'Show or change the text size',
    usage: '[size|+|-|reset]',
    args: [
      {
        name: 'size',
        optional: true,
        complete: () => [
          { value: '+', hint: 'Bigger' },
          { value: '-', hint: 'Smaller' },
          { value: 'reset', hint: String(FONT_SIZE.default) },
        ],
      },
    ],
    details: [
      `Sizes go from ${String(FONT_SIZE.min)} to ${String(FONT_SIZE.max)}. Ctrl+= and Ctrl+- work too.`,
    ],
    run: ({ print, args }) => {
      const cur = useTerminal.getState().fontSize
      const want = args[0]
      if (want === undefined) {
        print.line(`${String(cur)}px`)
        return
      }
      let size: number
      if (want === '+') size = cur + 1
      else if (want === '-') size = cur - 1
      else if (want === 'reset') size = FONT_SIZE.default
      else {
        size = Number(want.replace(/px$/i, ''))
        if (!Number.isFinite(size)) throw new CommandError("say a size, '+', '-' or 'reset'")
      }
      print.success(`Text size ${String(setFontSize(size))}px`)
    },
  },
]

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
