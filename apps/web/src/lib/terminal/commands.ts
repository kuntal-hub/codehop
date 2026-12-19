import {
  LIMITS,
  TAB_LANGUAGES,
  TAB_LANGUAGE_IDS,
  chatTextSchema,
  displayNameSchema,
  formatRoomCode,
  tabLanguageFromHint,
  tabTitleSchema,
  type TabLanguage,
  type TabMeta,
} from '@codehop/shared'
import {
  approveRequest,
  deleteRoom,
  denyRequest,
  makeHost,
  removeMember,
  updateSettings,
} from '@/lib/admin'
import { copyLastMessage, sendChat } from '@/lib/chat/chatActions'
import { copyText } from '@/lib/clipboard'
import { roomLink } from '@/lib/config'
import { getActiveEditor, revealWhenReady } from '@/lib/editor/activeEditor'
import { canExportNow, exportRoom, type ExportFormat } from '@/lib/export/exportRoom'
import { leaveRoom, renameMe } from '@/lib/session'
import { isMacPlatform, shortcutLabel } from '@/lib/shortcuts'
import { SOLO_OWNER_ID } from '@/lib/solo/soloMeta'
import { tabPermissions } from '@/lib/tabs/permissions'
import {
  canCreateTab,
  closeTab,
  copyTab,
  createTab,
  downloadTab,
  renameTab,
  setActiveTab,
  setAllMyTabsLocked,
  setTabLanguage,
  setTabLocked,
  tabText,
} from '@/lib/tabs/tabActions'
import { useChat } from '@/store/chat'
import type { ChatEntry } from '@/store/chatModel'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import type { MemberInfo, RoomInfo } from '@/store/roomModel'
import { newFileNameError, useTabs } from '@/store/tabs'
import { clearHistory, clearLines, useTerminal } from '@/store/terminal'
import { setPaletteOpen, setShareOpen, shell, type SideView } from '@/store/ui'
import { isSolo } from '@/store/workspace'
import { quote, usageLine, type Registry } from './parse'
import { killTerminal } from './sessions'
import { TERMINAL_COMMANDS } from './terminalCommands'
import {
  CommandError,
  type Candidate,
  type Cell,
  type CommandDef,
  type Completer,
  type Group,
  type Printer,
  type GroupId,
  type Seg,
} from './types'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const muted = (text: string): Seg => ({ text, tone: 'muted' })
const bold = (text: string): Seg => ({ text, tone: 'bold' })
/** A command shown as a link that runs it. */
const cmd = (line: string, label = line): Seg => ({ text: label, run: line })

function room(): RoomInfo {
  const info = useRoom.getState().info
  if (!info) throw new CommandError("you're not in a room")
  return info
}

function isHost(): boolean {
  return useRoom.getState().info?.viewerRole === 'host'
}

/** Who is acting on tabs: you in a room; in solo, the one local owner (and host). */
function actor(): { you: string; hostMemberId: string } {
  if (isSolo()) return { you: SOLO_OWNER_ID, hostMemberId: SOLO_OWNER_ID }
  const info = room()
  return { you: info.you, hostMemberId: info.hostMemberId }
}

function requireOnline(): void {
  // Solo applies everything on this device: there is no server to reach.
  if (isSolo()) return
  if (useConnection.getState().status !== 'connected') {
    throw new CommandError("you're offline. Try again once you're reconnected.")
  }
}

function memberName(memberId: string): string {
  const { members, info } = useRoom.getState()
  if (memberId === info?.you) return 'you'
  return members.find((m) => m.memberId === memberId)?.name ?? 'someone'
}

function time(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function ago(ts: number, now = Date.now()): string {
  const min = Math.round((now - ts) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${String(min)} min ago`
  const h = Math.floor(min / 60)
  return `${String(h)} h ${String(min % 60)} min ago`
}

/** Waits until `check` returns something, or gives up (null) after `ms` or on Ctrl+C. */
async function waitFor<T>(
  check: () => T | null | undefined | false,
  signal: AbortSignal,
  ms = 4000,
): Promise<T | null> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = check()
    if (value !== null && value !== undefined && value !== false) return value
    if (signal.aborted || Date.now() > deadline) return null
    await new Promise((r) => setTimeout(r, 40))
  }
}

function noAnswer(print: Printer): void {
  print.warn('No confirmation from the server yet. It may still go through.')
}

// --- tabs ---

function tabs(): TabMeta[] {
  return useTabs.getState().tabs
}

function activeTab(): TabMeta | undefined {
  const { tabs: all, activeId } = useTabs.getState()
  return all.find((t) => t.id === activeId)
}

/**
 * A tab by reference: its number in `ls` (`2` or `#2`), its name (any case), or the start of its
 * name if only one tab matches. No reference (or `.`) means the active tab.
 */
function findTab(ref: string | undefined): TabMeta {
  const all = tabs()
  if (ref === undefined || ref === '.' || ref === '') {
    const active = activeTab()
    if (!active)
      throw new CommandError('no tab is open', [muted('Create one with '), cmd('tab new')])
    return active
  }
  const num = /^#?(\d+)$/.exec(ref)
  if (num) {
    const tab = all[Number(num[1]) - 1]
    if (tab) return tab
  }
  const lower = ref.toLowerCase()
  const exact = all.filter((t) => t.title.toLowerCase() === lower)
  if (exact.length === 1 && exact[0]) return exact[0]
  const starts =
    exact.length > 1 ? exact : all.filter((t) => t.title.toLowerCase().startsWith(lower))
  if (starts.length === 1 && starts[0]) return starts[0]
  if (starts.length > 1) {
    throw new CommandError(`'${ref}' matches several tabs`, [
      muted('Use a number from '),
      cmd('ls'),
      muted(': '),
      ...starts.flatMap((t, i): Seg[] => [
        ...(i > 0 ? [muted(', ')] : []),
        `#${String(all.indexOf(t) + 1)} ${t.title}`,
      ]),
    ])
  }
  throw new CommandError(`no tab named '${ref}'`, [muted('See the open tabs with '), cmd('ls')])
}

const tabCompleter: Completer = () =>
  tabs().map((t) => ({ value: quote(t.title), hint: TAB_LANGUAGES[t.language].label }))

const languageCandidates = (): Candidate[] =>
  TAB_LANGUAGE_IDS.map((id) => ({ value: id, hint: TAB_LANGUAGES[id].label }))

function parseLanguage(word: string): TabLanguage {
  const lang =
    tabLanguageFromHint(word) ??
    TAB_LANGUAGE_IDS.find((id) => TAB_LANGUAGES[id].label.toLowerCase() === word.toLowerCase())
  if (!lang) {
    throw new CommandError(`unknown language '${word}'`, [
      muted('See the list with '),
      cmd('tab lang --list'),
    ])
  }
  return lang
}

function openTab(tab: TabMeta, line?: number): void {
  setActiveTab(tab.id)
  if (line !== undefined) revealWhenReady(tab.id, line)
}

/** `ls` output: one row per tab, names are links that open the tab. */
function printTabs(print: Printer): void {
  const all = tabs()
  if (all.length === 0) {
    print.line(muted('No tabs yet. Create one with '), cmd('tab new'))
    return
  }
  const activeId = useTabs.getState().activeId
  const solo = isSolo()
  print.table(
    all.map((t, i): Cell[] => {
      const active = t.id === activeId
      return [
        active ? { text: '●', tone: 'green', title: 'Active tab' } : '',
        muted(String(i + 1)),
        {
          text: t.title,
          tone: 'blue',
          action: () => {
            openTab(t)
          },
          title: `Open ${t.title}`,
        },
        TAB_LANGUAGES[t.language].label,
        // No owners and no locks when working alone.
        ...(solo
          ? []
          : [
              memberName(t.ownerId),
              t.lockedBy !== undefined
                ? ({ text: `locked by ${memberName(t.lockedBy)}`, tone: 'yellow' } satisfies Seg)
                : '',
            ]),
      ]
    }),
    solo ? ['', '#', 'Name', 'Language'] : ['', '#', 'Name', 'Language', 'Owner', ''],
  )
  print.line(
    muted(`${String(all.length)} of ${String(LIMITS.maxTabs)} tabs · click a name to open it`),
  )
}

// --- people ---

function members(): MemberInfo[] {
  return useRoom.getState().members
}

/** A member by name (any case), start of name, or number in `who`. */
function findMember(ref: string, opts: { notYou?: boolean } = {}): MemberInfo {
  const info = room()
  const all = members()
  const num = /^#?(\d+)$/.exec(ref)
  let found: MemberInfo[] = []
  if (num) {
    const m = all[Number(num[1]) - 1]
    if (m) found = [m]
  }
  if (found.length === 0) {
    const lower = ref.toLowerCase()
    found = all.filter((m) => m.name.toLowerCase() === lower)
    if (found.length === 0) found = all.filter((m) => m.name.toLowerCase().startsWith(lower))
  }
  if (found.length > 1) {
    throw new CommandError(`'${ref}' matches several people`, [
      muted('Use their number from '),
      cmd('who'),
    ])
  }
  const member = found[0]
  if (!member)
    throw new CommandError(`nobody named '${ref}' is here`, [muted('See who is with '), cmd('who')])
  if (opts.notYou === true && member.memberId === info.you) {
    throw new CommandError("you can't do that to yourself")
  }
  return member
}

const memberCompleter =
  (notYou: boolean): Completer =>
  () => {
    const you = useRoom.getState().info?.you
    return members()
      .filter((m) => !notYou || m.memberId !== you)
      .map((m) => ({ value: quote(m.name), hint: m.online ? 'online' : 'offline' }))
  }

function findRequest(ref: string) {
  const requests = useRoom.getState().joinRequests
  const num = /^#?(\d+)$/.exec(ref)
  if (num) {
    const r = requests[Number(num[1]) - 1]
    if (r) return r
  }
  const lower = ref.toLowerCase()
  const matches = requests.filter((r) => r.name.toLowerCase().startsWith(lower))
  if (matches.length > 1) {
    throw new CommandError(`'${ref}' matches several requests`, [
      muted('Use their number from '),
      cmd('requests'),
    ])
  }
  const r = matches[0]
  if (!r)
    throw new CommandError(`no join request from '${ref}'`, [
      muted('See them with '),
      cmd('requests'),
    ])
  return r
}

const requestCompleter: Completer = () => [
  { value: 'all', hint: 'every waiting request' },
  ...useRoom.getState().joinRequests.map((r) => ({ value: quote(r.name), hint: r.deviceLabel })),
]

// --- chat ---

function printMessage(print: Printer, m: ChatEntry, you: string | undefined): void {
  if (m.system === true) {
    print.line(muted(`[${time(m.createdAt)}] ${m.text}`))
    return
  }
  const mine = m.authorId === you
  const head: Seg[] = [
    muted(`[${time(m.createdAt)}] `),
    { text: m.authorName, tone: mine ? 'green' : 'cyan' },
    muted(': '),
  ]
  if (m.deleted === true) {
    print.line(...head, muted('(message deleted)'))
    return
  }
  const [first = '', ...more] = m.text.split('\n')
  const tail: Seg[] = []
  if (m.pending === true) tail.push(muted('  (sending…)'))
  if (m.editedAt !== undefined) tail.push(muted('  (edited)'))
  print.line(...head, first, ...tail)
  const indent = ' '.repeat(time(m.createdAt).length + 3)
  for (const l of more) print.line(indent, l)
}

// ---------------------------------------------------------------------------
// Groups and commands
// ---------------------------------------------------------------------------

export const GROUPS: Group[] = [
  { id: 'general', title: 'General' },
  { id: 'tabs', title: 'Tabs', keyword: 'tab', defaultCommand: 'tab list' },
  { id: 'chat', title: 'Chat', keyword: 'chat', defaultCommand: 'chat log' },
  { id: 'people', title: 'People', keyword: 'people', defaultCommand: 'people list' },
  { id: 'room', title: 'Room', keyword: 'room', defaultCommand: 'room info' },
  { id: 'view', title: 'View' },
  { id: 'terminal', title: 'Terminal', keyword: 'terminal', defaultCommand: 'terminal list' },
]

const SIDE_VIEWS: SideView[] = ['explorer', 'people', 'settings']
const TOGGLES = ['sidebar', 'chat', 'terminal'] as const
/** There is no People view or chat panel in solo. */
const sideViews = (): SideView[] =>
  isSolo() ? SIDE_VIEWS.filter((v) => v !== 'people') : SIDE_VIEWS
const toggles = (): readonly string[] => (isSolo() ? TOGGLES.filter((t) => t !== 'chat') : TOGGLES)
const oneOf = (words: readonly string[]): string =>
  words.length < 2
    ? (words[0] ?? '')
    : `${words
        .slice(0, -1)
        .map((w) => `'${w}'`)
        .join(', ')} or '${words.at(-1) ?? ''}'`
const EXPORTS: Record<string, ExportFormat> = {
  md: 'markdown',
  markdown: 'markdown',
  zip: 'zip',
  json: 'json',
}
const SETTINGS = {
  max: 'Max participants',
  join: 'Join mode',
  export: 'Who can export',
} as const
const JOIN_MODES = { auto: 'Join instantly', ask: 'Ask host first' } as const
const EXPORT_MODES = { all: 'Everyone', selected: 'Selected people', none: 'Host only' } as const

/** The groups that have commands in this mode (solo has no chat, people or room group). */
function availableGroups(solo: boolean): Group[] {
  const used = new Set(availableCommands(solo).map((c) => c.group))
  return GROUPS.filter((g) => used.has(g.id))
}

const commandCompleter: Completer = (_prefix, args) => {
  const commands = availableCommands(isSolo())
  // `help tab ` → the tab subcommands.
  const group = availableGroups(isSolo()).find((g) => g.keyword === args[0]?.toLowerCase())
  if (group && args.length === 1) {
    return commands
      .filter((c) => c.name.startsWith(`${group.keyword ?? ''} `))
      .map((c) => ({
        value: c.name.split(' ')[1] ?? '',
        hint: c.summary,
      }))
  }
  if (args.length > 0) return []
  return [
    ...availableGroups(isSolo()).map((g) => ({
      value: g.keyword ?? g.id,
      hint: `${g.title} commands`,
    })),
    ...commands
      .filter((c) => !c.name.includes(' '))
      .map((c) => ({
        value: c.name,
        hint: c.summary,
      })),
    ...commands.flatMap((c) =>
      (c.aliases ?? []).filter((a) => !a.includes(' ')).map((a) => ({ value: a, hint: c.summary })),
    ),
  ]
}

const COMMANDS: CommandDef[] = [
  // ---------------------------------------------------------------- general
  {
    name: 'help',
    aliases: ['?', 'man'],
    group: 'general',
    summary: 'List commands, or explain one',
    args: [{ name: 'command', optional: true, rest: true, complete: commandCompleter }],
    examples: ['help', 'help tab new', 'help chat'],
    run: ({ print, args }) => {
      help(print, args)
    },
  },
  {
    name: 'clear',
    aliases: ['cls'],
    group: 'general',
    summary: 'Clear the terminal (Ctrl+L)',
    run: ({ session }) => {
      clearLines(session)
    },
  },
  {
    name: 'history',
    group: 'general',
    summary: 'Show the commands you ran',
    usage: '[clear]',
    args: [
      {
        name: 'clear',
        optional: true,
        complete: () => [{ value: 'clear', hint: 'Forget the history' }],
      },
    ],
    details: ['!! runs the last command again, !n runs command number n.'],
    run: ({ print, args }) => {
      if (args[0] !== undefined) {
        if (args[0] !== 'clear') throw new CommandError(`unknown option '${args[0]}'`)
        clearHistory()
        print.success('History cleared')
        return
      }
      const { history } = useTerminal.getState()
      if (history.length === 0) {
        print.line(muted('No history yet.'))
        return
      }
      history.forEach((h, i) => {
        print.line(muted(String(i + 1).padStart(4) + '  '), { text: h, fill: h })
      })
    },
  },
  {
    name: 'whoami',
    group: 'general',
    summary: 'Show your name, role and device',
    run: ({ print }) => {
      if (isSolo()) {
        print.table([
          [muted('Name'), bold(usePrefs.getState().displayName ?? 'Guest')],
          [muted('Mode'), 'solo mode'],
        ])
        return
      }
      const info = room()
      const me = members().find((m) => m.memberId === info.you)
      print.table([
        [muted('Name'), bold(me?.name ?? usePrefs.getState().displayName ?? '')],
        [muted('Role'), info.viewerRole === 'host' ? { text: 'host', tone: 'yellow' } : 'member'],
        [muted('Device'), me?.deviceLabel ?? ''],
        [muted('Room'), formatRoomCode(info.code)],
        ...(me ? [[muted('Joined'), `${time(me.joinedAt)} (${ago(me.joinedAt)})`]] : []),
      ])
    },
  },
  {
    name: 'name',
    group: 'general',
    summary: 'Show or change your display name',
    args: [{ name: 'new-name', optional: true, rest: true }],
    examples: ['name', 'name Ada Lovelace'],
    run: ({ print, args }) => {
      if (args.length === 0) {
        print.line(usePrefs.getState().displayName ?? '')
        return
      }
      const parsed = displayNameSchema.safeParse(args.join(' '))
      if (!parsed.success) {
        throw new CommandError(`a name must be 1 to ${String(LIMITS.maxNameLength)} characters`)
      }
      // Solo has no room to tell: the name is only kept here.
      if (isSolo()) usePrefs.getState().setDisplayName(parsed.data)
      else renameMe(parsed.data)
      print.success(`You're now ${parsed.data}`)
    },
  },
  {
    name: 'echo',
    group: 'general',
    summary: 'Print some text',
    raw: true,
    args: [{ name: 'text', optional: true, rest: true }],
    run: ({ print, rest }) => {
      print.line(rest)
    },
  },
  {
    name: 'exit',
    group: 'general',
    summary: 'Close this terminal tab',
    details: [
      'Closing the last one hides the panel. To only hide it, press Ctrl+` or run toggle terminal.',
    ],
    run: ({ session }) => {
      // After this command has finished in the session it closes.
      setTimeout(() => {
        killTerminal(session)
      }, 0)
    },
  },

  // ---------------------------------------------------------------- tabs
  {
    name: 'tab list',
    aliases: ['ls', 'tabs'],
    group: 'tabs',
    summary: 'List the open tabs',
    run: ({ print }) => {
      printTabs(print)
    },
  },
  {
    name: 'tab open',
    aliases: ['open', 'cd'],
    group: 'tabs',
    summary: 'Switch to a tab, optionally at a line',
    usage: '<tab>[:line]',
    args: [{ name: 'tab', complete: tabCompleter }],
    details: [
      'A tab is its name, the start of its name, or its number in ls.',
      'Add :line to jump to a line, e.g. open main.py:42.',
    ],
    examples: ['open main.py', 'open 2', 'cd util:12'],
    run: ({ print, args }) => {
      const ref = args[0] ?? ''
      const at = /^(.*):(\d+)$/.exec(ref)
      const tab = findTab(at ? at[1] : ref)
      const line = at ? Number(at[2]) : undefined
      openTab(tab, line)
      print.line(
        muted('Opened '),
        { text: tab.title, tone: 'blue' },
        ...(line !== undefined ? [muted(` at line ${String(line)}`)] : []),
      )
    },
  },
  {
    name: 'tab new',
    aliases: ['touch', 'new'],
    group: 'tabs',
    summary: 'Create a tab',
    args: [{ name: 'name', optional: true }],
    flags: [
      {
        name: 'lang',
        short: 'l',
        value: 'language',
        summary: 'Language (default: from the extension)',
        complete: languageCandidates,
      },
    ],
    details: ['The language follows the extension: main.py is Python. Everyone sees the new tab.'],
    examples: ['tab new', 'touch main.py', 'tab new notes --lang markdown'],
    run: async ({ print, args, flags, signal }) => {
      const { you } = actor()
      if (!canCreateTab()) {
        throw new CommandError(
          `${isSolo() ? 'you' : 'a room'} can have at most ${String(LIMITS.maxTabs)} tabs`,
        )
      }
      requireOnline()
      let title: string | undefined
      if (args[0] !== undefined) {
        const parsed = tabTitleSchema.safeParse(args[0])
        if (!parsed.success) {
          throw new CommandError(
            `a tab name must be 1 to ${String(LIMITS.maxTabTitleLength)} characters`,
          )
        }
        title = parsed.data
        if (tabs().some((t) => t.title.toLowerCase() === title?.toLowerCase())) {
          throw new CommandError(`a tab named '${title}' already exists`, [
            muted('Open it with '),
            cmd(`open ${quote(title)}`),
          ])
        }
      }
      const language = typeof flags.lang === 'string' ? parseLanguage(flags.lang) : undefined
      const before = new Set(tabs().map((t) => t.id))
      createTab({ ...(title !== undefined ? { title } : {}), ...(language ? { language } : {}) })
      const created = await waitFor(
        () => tabs().find((t) => !before.has(t.id) && t.ownerId === you),
        signal,
      )
      if (!created) {
        noAnswer(print)
        return
      }
      print.success(`Created ${created.title} (${TAB_LANGUAGES[created.language].label})`)
    },
  },
  {
    name: 'tab rename',
    aliases: ['mv'],
    group: 'tabs',
    summary: 'Rename a tab (the active one if you give one name)',
    usage: '[tab] <new-name>',
    args: [
      { name: 'tab', complete: tabCompleter },
      { name: 'new-name', optional: true },
    ],
    details: ['Renaming to a name with an extension also changes the language, as in VS Code.'],
    examples: ['tab rename app.ts', 'mv Untitled-1 server.go'],
    run: async ({ print, args, signal }) => {
      const [a = '', b] = args
      const tab = b === undefined ? findTab(undefined) : findTab(a)
      const next = b ?? a
      const { you, hostMemberId } = actor()
      if (!tabPermissions(tab, you, hostMemberId).canRename) {
        throw new CommandError(
          `${tab.title} is locked by ${memberName(tab.lockedBy ?? tab.ownerId)}`,
        )
      }
      const parsed = tabTitleSchema.safeParse(next)
      if (!parsed.success)
        throw new CommandError(
          `a tab name must be 1 to ${String(LIMITS.maxTabTitleLength)} characters`,
        )
      if (parsed.data === tab.title) {
        print.line(muted(`${tab.title} already has that name.`))
        return
      }
      requireOnline()
      if (isSolo()) {
        // Nothing but this device checks the name, so check it as the new-file box does.
        const error = newFileNameError(
          parsed.data,
          tabs().filter((t) => t.id !== tab.id),
        )
        if (error !== null) throw new CommandError(error)
      }
      const old = tab.title
      renameTab(tab, parsed.data)
      const done = await waitFor(
        () => tabs().find((t) => t.id === tab.id && t.title !== old),
        signal,
      )
      if (!done) noAnswer(print)
      else print.success(`Renamed ${old} → ${done.title}`)
    },
  },
  {
    name: 'tab close',
    aliases: ['rm'],
    group: 'tabs',
    summary: 'Close a tab',
    args: [{ name: 'tab', optional: true, complete: tabCompleter }],
    flags: [{ name: 'yes', short: 'y', summary: "Don't ask to confirm" }],
    details: ['In a room the tab is closed for everyone.'],
    run: async ({ print, args, flags, confirm, signal }) => {
      const tab = findTab(args[0])
      const { you, hostMemberId } = actor()
      if (!tabPermissions(tab, you, hostMemberId).canClose) {
        throw new CommandError(`only ${memberName(tab.ownerId)} or the host can close ${tab.title}`)
      }
      requireOnline()
      const question = isSolo() ? `Close ${tab.title}?` : `Close ${tab.title} for everyone?`
      if (flags.yes !== true && !(await confirm([question]))) {
        print.line(muted('Kept it open.'))
        return
      }
      closeTab(tab)
      const done = await waitFor(() => !tabs().some((t) => t.id === tab.id), signal)
      if (!done) noAnswer(print)
      else print.success(`Closed ${tab.title}`)
    },
  },
  {
    name: 'tab lang',
    aliases: ['lang'],
    group: 'tabs',
    summary: "Show or set a tab's language",
    usage: '[tab] [language] [--list]',
    args: [
      {
        name: 'tab',
        optional: true,
        complete: () => [...tabCompleter('', []), ...languageCandidates()],
      },
      { name: 'language', optional: true, complete: languageCandidates },
    ],
    flags: [{ name: 'list', summary: 'List every language' }],
    examples: ['tab lang', 'tab lang python', 'lang notes.txt markdown'],
    run: async ({ print, args, flags, signal }) => {
      if (flags.list === true) {
        print.table(
          TAB_LANGUAGE_IDS.map((id) => [
            { text: id, tone: 'cyan' },
            TAB_LANGUAGES[id].label,
            muted(`.${TAB_LANGUAGES[id].ext}`),
          ]),
          ['Id', 'Name', 'Ext'],
        )
        return
      }
      const [a, b] = args
      let tab: TabMeta
      let langWord: string | undefined
      if (b !== undefined) {
        tab = findTab(a)
        langWord = b
      } else if (a !== undefined && tabs().some((t) => t.title.toLowerCase() === a.toLowerCase())) {
        tab = findTab(a)
      } else {
        tab = findTab(undefined)
        langWord = a
      }
      if (langWord === undefined) {
        print.line(
          { text: tab.title, tone: 'blue' },
          muted(' is '),
          TAB_LANGUAGES[tab.language].label,
        )
        return
      }
      const lang = parseLanguage(langWord)
      const { you, hostMemberId } = actor()
      if (!tabPermissions(tab, you, hostMemberId).canEdit) {
        throw new CommandError(
          `${tab.title} is locked by ${memberName(tab.lockedBy ?? tab.ownerId)}`,
        )
      }
      if (lang === tab.language) {
        print.line(muted(`${tab.title} is already ${TAB_LANGUAGES[lang].label}.`))
        return
      }
      requireOnline()
      setTabLanguage(tab, lang)
      const done = await waitFor(
        () => tabs().find((t) => t.id === tab.id && t.language === lang),
        signal,
      )
      if (!done) noAnswer(print)
      else if (done.title !== tab.title) {
        print.success(`${tab.title} is now ${done.title} (${TAB_LANGUAGES[lang].label})`)
      } else print.success(`${tab.title} is now ${TAB_LANGUAGES[lang].label}`)
    },
  },
  ...(['lock', 'unlock'] as const).map((verb): CommandDef => ({
    name: `tab ${verb}`,
    aliases: [verb],
    group: 'tabs',
    summary: verb === 'lock' ? 'Make your tab read-only for others' : 'Let others edit a tab again',
    roomOnly: true,
    args: [{ name: 'tab', optional: true, complete: tabCompleter }],
    flags: [
      { name: 'all', short: 'a', summary: `${verb === 'lock' ? 'Lock' : 'Unlock'} all your tabs` },
    ],
    details:
      verb === 'lock'
        ? ['Only the owner can lock a tab. The host can force-unlock any tab.']
        : ['The owner and the host can unlock a tab.'],
    run: async ({ print, args, flags, signal }) => {
      const locked = verb === 'lock'
      const info = room()
      if (flags.all === true) {
        const mine = tabs().filter((t) => t.ownerId === info.you)
        if (mine.length === 0) throw new CommandError("you don't own any tabs")
        requireOnline()
        setAllMyTabsLocked(locked)
        const done = await waitFor(
          () =>
            tabs()
              .filter((t) => t.ownerId === info.you)
              .every((t) => (t.lockedBy !== undefined) === locked),
          signal,
        )
        if (!done) noAnswer(print)
        else
          print.success(
            `${locked ? 'Locked' : 'Unlocked'} your ${String(mine.length)} tab${mine.length === 1 ? '' : 's'}`,
          )
        return
      }
      const tab = findTab(args[0])
      const perms = tabPermissions(tab, info.you, info.hostMemberId)
      if (locked && perms.locked) throw new CommandError(`${tab.title} is already locked`)
      if (!locked && !perms.locked) throw new CommandError(`${tab.title} isn't locked`)
      if (locked && !perms.canLock)
        throw new CommandError(`only ${memberName(tab.ownerId)} can lock ${tab.title}`)
      if (!locked && !perms.canUnlock)
        throw new CommandError(
          `only ${memberName(tab.ownerId)} or the host can unlock ${tab.title}`,
        )
      requireOnline()
      setTabLocked(tab, locked)
      const done = await waitFor(
        () => tabs().find((t) => t.id === tab.id && (t.lockedBy !== undefined) === locked),
        signal,
      )
      if (!done) noAnswer(print)
      else print.success(`${locked ? 'Locked' : 'Unlocked'} ${tab.title}`)
    },
  })),
  {
    name: 'tab cat',
    aliases: ['cat'],
    group: 'tabs',
    summary: "Print a tab's contents",
    args: [{ name: 'tab', optional: true, complete: tabCompleter }],
    flags: [{ name: 'lines', short: 'n', value: 'range', summary: 'Only these lines, e.g. 10-20' }],
    examples: ['cat', 'cat main.py', 'cat main.py -n 10-30'],
    run: ({ print, args, flags }) => {
      const tab = findTab(args[0])
      const text = tabText(tab.id)
      if (text === '') {
        print.line(muted(`${tab.title} is empty.`))
        return
      }
      const all = text.split('\n')
      let from = 1
      let to = all.length
      if (typeof flags.lines === 'string') {
        const m = /^(\d+)(?:-(\d*))?$/.exec(flags.lines)
        if (!m) throw new CommandError('a range looks like 10-20, 10- or 10')
        from = Math.max(1, Number(m[1]))
        to = m[2] === undefined ? from : m[2] === '' ? all.length : Number(m[2])
        if (from > all.length)
          throw new CommandError(`${tab.title} has only ${String(all.length)} lines`)
      }
      const MAX = 500
      const end = Math.min(to, all.length, from + MAX - 1)
      print.code(all.slice(from - 1, end).join('\n'), tab.language, from)
      if (end < Math.min(to, all.length)) {
        print.line(
          muted(`… ${String(Math.min(to, all.length) - end)} more lines. Show them with `),
          cmd(`cat ${quote(tab.title)} -n ${String(end + 1)}-`),
        )
      }
    },
  },
  {
    name: 'grep',
    aliases: ['tab grep', 'find'],
    group: 'tabs',
    summary: 'Search the text of every tab (or one)',
    args: [{ name: 'text' }, { name: 'tab', optional: true, complete: tabCompleter }],
    flags: [{ name: 'case', short: 'c', summary: 'Match upper/lower case exactly' }],
    details: ['Click a result to jump to that line.'],
    examples: ['grep TODO', 'grep "fetch(" api.ts'],
    run: ({ print, args, flags }) => {
      const [needle = '', ref] = args
      const exact = flags.case === true
      const scope = ref !== undefined ? [findTab(ref)] : tabs()
      const MAX = 200
      let count = 0
      const hitTabs = new Set<string>()
      outer: for (const tab of scope) {
        const lines = tabText(tab.id).split('\n')
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? ''
          const hay = exact ? line : line.toLowerCase()
          const pin = exact ? needle : needle.toLowerCase()
          const at = hay.indexOf(pin)
          if (at < 0) continue
          count++
          hitTabs.add(tab.id)
          if (count > MAX) break outer
          const shown = line.length > 200 ? `${line.slice(0, 200)}…` : line
          const loc = `${tab.title}:${String(i + 1)}`
          print.line(
            {
              text: loc,
              tone: 'magenta',
              action: () => {
                openTab(tab, i + 1)
              },
              title: `Open ${loc}`,
            },
            muted(': '),
            shown.slice(0, at),
            { text: shown.slice(at, at + needle.length), tone: 'red' },
            shown.slice(at + needle.length),
          )
        }
      }
      if (count === 0) {
        print.line(muted(`No matches for '${needle}'.`))
        return
      }
      print.line(
        muted(
          count > MAX
            ? `Showing the first ${String(MAX)} matches.`
            : `${String(count)} match${count === 1 ? '' : 'es'} in ${String(hitTabs.size)} tab${hitTabs.size === 1 ? '' : 's'}`,
        ),
      )
    },
  },
  {
    name: 'tab copy',
    group: 'tabs',
    summary: "Copy a tab's text to the clipboard",
    args: [{ name: 'tab', optional: true, complete: tabCompleter }],
    run: ({ args }) => {
      copyTab(findTab(args[0]))
    },
  },
  {
    name: 'tab download',
    group: 'tabs',
    summary: 'Download a tab as a file',
    args: [{ name: 'tab', optional: true, complete: tabCompleter }],
    run: ({ print, args }) => {
      const tab = findTab(args[0])
      downloadTab(tab)
      print.success(`Downloading ${tab.title}`)
    },
  },

  // ---------------------------------------------------------------- chat
  {
    name: 'say',
    aliases: ['chat send'],
    group: 'chat',
    summary: 'Send a chat message',
    roomOnly: true,
    raw: true,
    args: [{ name: 'message', rest: true }],
    details: ['Everything after the command is sent as typed, Markdown included.'],
    examples: ['say hello everyone', 'say `npm run dev` works now'],
    run: ({ print, rest }) => {
      room()
      const text = rest.trim()
      if (!chatTextSchema.safeParse(text).success) {
        throw new CommandError(
          `a message must be 1 byte to ${String(LIMITS.maxMessageBytes / 1024)} KB`,
        )
      }
      sendChat(text)
      print.line({ text: '→ ', tone: 'green' }, muted('sent'))
    },
  },
  {
    name: 'chat log',
    aliases: ['messages'],
    group: 'chat',
    summary: 'Show the latest messages',
    roomOnly: true,
    args: [{ name: 'count', optional: true }],
    examples: ['chat log', 'chat log 50'],
    run: ({ print, args }) => {
      const n = args[0] === undefined ? 10 : Number(args[0])
      if (!Number.isInteger(n) || n < 1) throw new CommandError('the count must be a whole number')
      const all = useChat.getState().messages
      if (all.length === 0) {
        print.line(muted('No messages yet. Send one with '), {
          text: 'say <message>',
          fill: 'say ',
        })
        return
      }
      const you = useRoom.getState().info?.you
      if (all.length > n) print.line(muted(`… ${String(all.length - n)} earlier messages`))
      for (const m of all.slice(-n)) printMessage(print, m, you)
    },
  },
  {
    name: 'chat tail',
    aliases: ['tail'],
    group: 'chat',
    summary: 'Follow the chat live until Ctrl+C',
    roomOnly: true,
    run: async ({ print, signal }) => {
      const you = room().you
      const seen = new Set(
        useChat
          .getState()
          .messages.filter((m) => m.pending !== true)
          .map((m) => m.id),
      )
      print.line(muted('Following the chat. Press Ctrl+C to stop.'))
      const unsubscribe = useChat.subscribe((s) => {
        for (const m of s.messages) {
          if (m.pending === true || seen.has(m.id)) continue
          seen.add(m.id)
          printMessage(print, m, you)
        }
      })
      await new Promise<void>((resolveWait) => {
        signal.addEventListener('abort', () => {
          resolveWait()
        })
      })
      unsubscribe()
    },
  },
  {
    name: 'chat copy',
    group: 'chat',
    summary: 'Copy the last message',
    roomOnly: true,
    run: () => {
      copyLastMessage()
    },
  },
  {
    name: 'chat autocopy',
    aliases: ['autocopy'],
    group: 'chat',
    summary: "Copy others' new messages automatically",
    roomOnly: true,
    usage: '[on|off]',
    args: [
      {
        name: 'on|off',
        optional: true,
        complete: () => [{ value: 'on' }, { value: 'off' }],
      },
    ],
    run: ({ print, args }) => {
      const { autoCopy, setAutoCopy } = usePrefs.getState()
      if (args[0] === undefined) {
        print.line('Auto-copy is ', autoCopy ? { text: 'on', tone: 'green' } : muted('off'))
        return
      }
      const v = args[0].toLowerCase()
      if (v !== 'on' && v !== 'off') throw new CommandError("say 'on' or 'off'")
      setAutoCopy(v === 'on')
      print.success(`Auto-copy ${v}`)
    },
  },

  // ---------------------------------------------------------------- people
  {
    name: 'people list',
    aliases: ['who', 'users'],
    group: 'people',
    summary: "List who's in the room",
    roomOnly: true,
    run: ({ print }) => {
      const info = room()
      const host = info.viewerRole === 'host'
      const all = members()
      print.table(
        all.map((m, i) => [
          m.online ? { text: '●', tone: 'green', title: 'online' } : muted('○'),
          muted(String(i + 1)),
          m.memberId === info.you ? { text: `${m.name} (you)`, tone: 'bold' } : m.name,
          m.role === 'host' ? { text: 'host', tone: 'yellow' } : muted('member'),
          m.deviceLabel,
          muted(m.online ? `joined ${time(m.joinedAt)}` : `seen ${time(m.lastSeen)}`),
          ...(host ? [muted(m.ip ?? '')] : []),
        ]),
        ['', '#', 'Name', 'Role', 'Device', '', ...(host ? ['IP'] : [])],
      )
      const online = all.filter((m) => m.online).length
      print.line(muted(`${String(online)} online · max ${String(info.settings.maxParticipants)}`))
      const waiting = useRoom.getState().joinRequests.length
      if (host && waiting > 0) {
        print.line(
          { text: `${String(waiting)} waiting to join · `, tone: 'yellow' },
          cmd('requests'),
        )
      }
    },
  },
  {
    name: 'people requests',
    aliases: ['requests'],
    group: 'people',
    summary: 'List people waiting to join',
    roomOnly: true,
    hostOnly: true,
    run: ({ print }) => {
      const requests = useRoom.getState().joinRequests
      if (requests.length === 0) {
        print.line(muted('Nobody is waiting.'))
        return
      }
      const now = Date.now()
      print.table(
        requests.map((r, i) => {
          const left = Math.max(0, Math.ceil((r.expiresAt - now) / 1000))
          return [
            muted(String(i + 1)),
            bold(r.name),
            r.deviceLabel,
            muted(r.ip),
            muted(`${String(Math.floor(left / 60))}:${String(left % 60).padStart(2, '0')} left`),
            cmd(`approve ${String(i + 1)}`, 'approve'),
            cmd(`deny ${String(i + 1)}`, 'deny'),
          ]
        }),
        ['#', 'Name', 'Device', 'IP', '', '', ''],
      )
    },
  },
  ...(['approve', 'deny'] as const).map((verb): CommandDef => ({
    name: `people ${verb}`,
    aliases: [verb],
    group: 'people',
    summary: verb === 'approve' ? 'Let a waiting person in' : 'Turn a join request down',
    roomOnly: true,
    hostOnly: true,
    args: [{ name: 'person|all', complete: requestCompleter }],
    examples: [`${verb} 1`, `${verb} all`],
    run: ({ print, args }) => {
      const ref = args[0] ?? ''
      const requests = useRoom.getState().joinRequests
      const act = verb === 'approve' ? approveRequest : denyRequest
      if (requests.length === 0) throw new CommandError('nobody is waiting')
      requireOnline()
      const picked = ref.toLowerCase() === 'all' ? requests : [findRequest(ref)]
      for (const r of picked) act(r.requestId)
      print.success(
        `${verb === 'approve' ? 'Approved' : 'Denied'} ${picked.map((r) => r.name).join(', ')}`,
      )
    },
  })),
  {
    name: 'people kick',
    aliases: ['kick'],
    group: 'people',
    summary: 'Remove someone from the room',
    roomOnly: true,
    hostOnly: true,
    args: [{ name: 'person', complete: memberCompleter(true) }],
    flags: [
      { name: 'block', short: 'b', summary: 'Also block their network (IP) from joining' },
      { name: 'yes', short: 'y', summary: "Don't ask to confirm" },
    ],
    details: [
      "They can't rejoin from that device. Their tabs stay.",
      '--block also stops anyone on the same network (shared Wi-Fi) from joining.',
    ],
    run: async ({ print, args, flags, confirm, signal }) => {
      const m = findMember(args[0] ?? '', { notYou: true })
      const block = flags.block === true
      if (flags.yes !== true) {
        if (block) print.warn(`This also blocks everyone else on ${m.ip ?? 'their network'}.`)
        if (!(await confirm([`Remove ${m.name}${block ? ' and block their network' : ''}?`]))) {
          print.line(muted(`${m.name} stays.`))
          return
        }
      }
      requireOnline()
      removeMember(m.memberId, block)
      const gone = await waitFor(() => !members().some((x) => x.memberId === m.memberId), signal)
      if (!gone) noAnswer(print)
      else print.success(`Removed ${m.name}${block ? ' and blocked their network' : ''}`)
    },
  },
  {
    name: 'people host',
    aliases: ['make-host'],
    group: 'people',
    summary: 'Hand the host role to someone',
    roomOnly: true,
    hostOnly: true,
    args: [{ name: 'person', complete: memberCompleter(true) }],
    flags: [{ name: 'yes', short: 'y', summary: "Don't ask to confirm" }],
    details: ['You become a regular member. Only the new host can give the role back.'],
    run: async ({ print, args, flags, confirm, signal }) => {
      const m = findMember(args[0] ?? '', { notYou: true })
      if (!m.online) throw new CommandError(`${m.name} is offline`)
      if (
        flags.yes !== true &&
        !(await confirm([`Make ${m.name} the host? You become a member.`]))
      ) {
        print.line(muted('You stay the host.'))
        return
      }
      requireOnline()
      makeHost(m.memberId)
      const done = await waitFor(() => useRoom.getState().info?.hostMemberId === m.memberId, signal)
      if (!done) noAnswer(print)
      else print.success(`${m.name} is now the host`)
    },
  },

  // ---------------------------------------------------------------- room
  {
    name: 'room info',
    aliases: ['status'],
    group: 'room',
    summary: 'Show the room: code, host, people, settings',
    roomOnly: true,
    run: ({ print }) => {
      const info = room()
      const all = members()
      const link = roomLink(info.code)
      const status = useConnection.getState().status
      print.table([
        [muted('Room'), bold(formatRoomCode(info.code))],
        [
          muted('Link'),
          { text: link, tone: 'blue', action: () => void copyText(link), title: 'Copy link' },
        ],
        [muted('Host'), memberName(info.hostMemberId)],
        [
          muted('People'),
          `${String(all.filter((m) => m.online).length)} online · max ${String(info.settings.maxParticipants)}`,
        ],
        [muted('Tabs'), `${String(tabs().length)} of ${String(LIMITS.maxTabs)}`],
        [muted('Join'), JOIN_MODES[info.settings.joinMode]],
        [muted('Export'), EXPORT_MODES[info.settings.exportPolicy.mode]],
        [muted('Created'), `${time(info.createdAt)} (${ago(info.createdAt)})`],
        [
          muted('Server'),
          status === 'connected'
            ? { text: 'connected', tone: 'green' }
            : { text: status === 'connecting' ? 'connecting…' : 'reconnecting…', tone: 'yellow' },
        ],
      ])
    },
  },
  ...(['link', 'code'] as const).map((what): CommandDef => ({
    name: `room ${what}`,
    group: 'room',
    summary: what === 'link' ? 'Copy the invite link' : 'Copy the room code',
    roomOnly: true,
    run: async ({ print }) => {
      const info = room()
      const value = what === 'link' ? roomLink(info.code) : formatRoomCode(info.code)
      print.line(bold(value))
      if (await copyText(value)) print.success('Copied to the clipboard')
      else print.warn('The browser blocked the clipboard. Copy it from above.')
    },
  })),
  {
    name: 'room share',
    aliases: ['share', 'qr'],
    group: 'room',
    summary: 'Show the QR code and invite link',
    roomOnly: true,
    run: () => {
      setShareOpen(true)
    },
  },
  {
    name: 'room set',
    group: 'room',
    summary: 'Change a room setting',
    roomOnly: true,
    hostOnly: true,
    usage: '<max|join|export> <value>',
    args: [
      {
        name: 'setting',
        optional: true,
        complete: () => {
          const s = useRoom.getState().info?.settings
          return [
            { value: 'max', hint: `${SETTINGS.max} (${String(s?.maxParticipants ?? '')})` },
            { value: 'join', hint: `${SETTINGS.join} (${s ? JOIN_MODES[s.joinMode] : ''})` },
            {
              value: 'export',
              hint: `${SETTINGS.export} (${s ? EXPORT_MODES[s.exportPolicy.mode] : ''})`,
            },
          ]
        },
      },
      {
        name: 'value',
        optional: true,
        complete: (_p, args) => {
          switch (args[0]) {
            case 'max':
              return Array.from(
                { length: LIMITS.maxParticipants - LIMITS.minParticipants + 1 },
                (_, i) => ({
                  value: String(LIMITS.minParticipants + i),
                }),
              )
            case 'join':
              return Object.entries(JOIN_MODES).map(([value, hint]) => ({ value, hint }))
            case 'export':
              return Object.entries(EXPORT_MODES).map(([value, hint]) => ({ value, hint }))
            default:
              return []
          }
        },
      },
    ],
    details: [
      `max     ${String(LIMITS.minParticipants)} to ${String(LIMITS.maxParticipants)} people`,
      'join    auto (join instantly) or ask (the host approves)',
      'export  all, selected (pick people in Settings) or none (host only)',
    ],
    examples: ['room set max 5', 'room set join ask', 'room set export none'],
    run: async ({ print, args, signal }) => {
      const info = room()
      const [key, value] = args
      if (key === undefined) {
        print.table([
          [{ text: 'max', tone: 'cyan' }, String(info.settings.maxParticipants)],
          [
            { text: 'join', tone: 'cyan' },
            info.settings.joinMode,
            muted(JOIN_MODES[info.settings.joinMode]),
          ],
          [
            { text: 'export', tone: 'cyan' },
            info.settings.exportPolicy.mode,
            muted(EXPORT_MODES[info.settings.exportPolicy.mode]),
          ],
        ])
        return
      }
      if (value === undefined) throw new CommandError(`missing a value for '${key}'`)
      requireOnline()
      let check: () => boolean
      if (key === 'max') {
        const n = Number(value)
        if (!Number.isInteger(n) || n < LIMITS.minParticipants || n > LIMITS.maxParticipants) {
          throw new CommandError(
            `max must be ${String(LIMITS.minParticipants)} to ${String(LIMITS.maxParticipants)}`,
          )
        }
        updateSettings({ maxParticipants: n })
        check = () => useRoom.getState().info?.settings.maxParticipants === n
      } else if (key === 'join') {
        const mode = value === 'instant' ? 'auto' : value
        if (mode !== 'auto' && mode !== 'ask')
          throw new CommandError("join must be 'auto' or 'ask'")
        updateSettings({ joinMode: mode })
        check = () => useRoom.getState().info?.settings.joinMode === mode
      } else if (key === 'export') {
        if (value !== 'all' && value !== 'selected' && value !== 'none') {
          throw new CommandError("export must be 'all', 'selected' or 'none'")
        }
        updateSettings({
          exportPolicy: { mode: value, allowed: info.settings.exportPolicy.allowed },
        })
        check = () => useRoom.getState().info?.settings.exportPolicy.mode === value
        if (value === 'selected') {
          print.line(muted('Pick who may export in '), cmd('show settings', 'Settings'))
        }
      } else {
        throw new CommandError(`unknown setting '${key}'`, [muted('Settings: max, join, export')])
      }
      const done = await waitFor(check, signal)
      if (!done) noAnswer(print)
      else print.success(`${SETTINGS[key]} updated`)
    },
  },
  {
    name: 'room export',
    aliases: ['export'],
    group: 'room',
    summary: 'Download the room (chat and tabs)',
    roomOnly: true,
    usage: '<md|zip|json>',
    args: [
      {
        name: 'format',
        complete: () => [
          { value: 'md', hint: 'Markdown: chat and tabs in one file' },
          { value: 'zip', hint: 'Each tab as a file' },
          { value: 'json', hint: 'Can be imported into a new room' },
        ],
      },
    ],
    run: ({ print, args }) => {
      const format = EXPORTS[(args[0] ?? '').toLowerCase()]
      if (!format) throw new CommandError("the format must be 'md', 'zip' or 'json'")
      if (!canExportNow()) throw new CommandError('the host has turned off export for you')
      exportRoom(format)
      print.success('Download started')
    },
  },
  {
    name: 'room leave',
    aliases: ['leave', 'quit'],
    group: 'room',
    summary: 'Leave the room',
    roomOnly: true,
    flags: [{ name: 'yes', short: 'y', summary: "Don't ask to confirm" }],
    run: async ({ navigate, print, flags, confirm }) => {
      if (flags.yes !== true && !(await confirm(['Leave this room?']))) {
        print.line(muted('You stay in the room.'))
        return
      }
      leaveRoom()
      navigate('/')
    },
  },
  {
    name: 'room delete',
    group: 'room',
    summary: 'End the room for everyone',
    roomOnly: true,
    hostOnly: true,
    flags: [{ name: 'yes', short: 'y', summary: "Don't ask to confirm" }],
    details: ['Everyone is disconnected and the chat and tabs are gone for good.'],
    run: async ({ print, flags, confirm }) => {
      room()
      requireOnline()
      if (flags.yes !== true) {
        print.warn('Everyone is disconnected and the chat and tabs are gone for good.')
        if (!(await confirm([{ text: 'Delete this room for everyone?', tone: 'red' }]))) {
          print.line(muted('The room stays.'))
          return
        }
      }
      deleteRoom()
    },
  },

  // ---------------------------------------------------------------- view
  {
    name: 'show',
    group: 'view',
    summary: 'Show a side bar view',
    usage: '<explorer|people|settings>',
    args: [
      {
        name: 'view',
        complete: () => sideViews().map((value) => ({ value })),
      },
    ],
    run: ({ args }) => {
      const view = (args[0] ?? '').toLowerCase()
      if (!sideViews().includes(view as SideView)) {
        throw new CommandError(`the view must be ${oneOf(sideViews())}`)
      }
      shell.showView(view as SideView)
    },
  },
  {
    name: 'toggle',
    group: 'view',
    summary: 'Show or hide a panel',
    usage: '<sidebar|chat|terminal>',
    args: [{ name: 'panel', complete: () => toggles().map((value) => ({ value })) }],
    run: ({ args }) => {
      const panel = (args[0] ?? '').toLowerCase()
      if (!toggles().includes(panel)) {
        throw new CommandError(`the panel must be ${oneOf(toggles())}`)
      }
      if (panel === 'sidebar') shell.toggleSideBar()
      else if (panel === 'chat') shell.toggleChat()
      else shell.toggleTerminal(false)
    },
  },
  {
    name: 'focus',
    group: 'view',
    summary: 'Move the cursor to the editor or the chat',
    usage: '<editor|chat>',
    args: [
      {
        name: 'target',
        complete: () => [{ value: 'editor' }, ...(isSolo() ? [] : [{ value: 'chat' }])],
      },
    ],
    run: ({ args }) => {
      const target = (args[0] ?? '').toLowerCase()
      if (target === 'chat' && !isSolo()) {
        shell.focusChat()
      } else if (target === 'editor') {
        const editor = getActiveEditor()
        if (!editor) throw new CommandError('no tab is open')
        setTimeout(() => {
          editor.focus()
        }, 0)
      } else {
        throw new CommandError(isSolo() ? "say 'editor'" : "say 'editor' or 'chat'")
      }
    },
  },
  {
    name: 'theme',
    group: 'view',
    summary: 'Switch between light and dark',
    usage: '[light|dark]',
    args: [
      {
        name: 'theme',
        optional: true,
        complete: () => [{ value: 'light' }, { value: 'dark' }],
      },
    ],
    run: ({ print, args }) => {
      const { theme, toggleTheme } = usePrefs.getState()
      const want = args[0]?.toLowerCase()
      if (want !== undefined && want !== 'light' && want !== 'dark') {
        throw new CommandError("say 'light' or 'dark'")
      }
      if (want !== theme) toggleTheme()
      print.success(`${usePrefs.getState().theme === 'dark' ? 'Dark' : 'Light'} theme`)
    },
  },
  {
    name: 'palette',
    group: 'view',
    summary: 'Open the command palette',
    run: () => {
      setTimeout(() => {
        setPaletteOpen(true)
      }, 0)
    },
  },
  {
    name: 'keys',
    aliases: ['shortcuts'],
    group: 'view',
    summary: 'List keyboard shortcuts',
    run: ({ print }) => {
      const mac = isMacPlatform()
      const row = (keys: string, what: string): Seg[] => [{ text: keys, tone: 'cyan' }, what]
      print.line(bold('App'))
      print.table([
        row(shortcutLabel('toggleTerminal', mac), 'Show or hide the terminal'),
        row(`${shortcutLabel('palette', mac)}  or  F1`, 'Command palette'),
        ...(isSolo()
          ? []
          : [
              row(shortcutLabel('focusChat', mac), 'Focus the chat'),
              row(
                `${shortcutLabel('copyLastMessage', mac)}  or  ${mac ? '⌥⇧C' : 'Alt+Shift+C'}`,
                'Copy the last message',
              ),
            ]),
        row(shortcutLabel('switchTab', mac), 'Switch to tab 1–9'),
        row(shortcutLabel('toggleWordWrap', mac), 'Turn word wrap on or off in the editor'),
      ])
      print.line(bold('Terminal'))
      print.table([
        row('Tab', 'Complete the word; press again to cycle'),
        row('↑ ↓', 'Previous / next command'),
        row('→', 'Accept the grey suggestion'),
        row('Ctrl+C', 'Cancel the line or stop a command'),
        row('Ctrl+L', 'Clear the screen'),
        row('Ctrl+U', 'Delete to the start of the line'),
        row('Esc', 'Hide suggestions, or clear the line'),
        row('!!  !n', 'Run the last command / command n again'),
        row('Ctrl+F', 'Find in the output'),
        row(mac ? '⌃⇧`' : 'Ctrl+Shift+`', 'New terminal'),
        row(mac ? '⌃⇧5' : 'Ctrl+Shift+5', 'Split the terminal'),
        row('Alt+]  Alt+[', 'Next / previous terminal'),
        row('Ctrl+=  Ctrl+-', 'Bigger / smaller text'),
        row('F2', 'Rename the terminal (on its tab)'),
      ])
    },
  },
  ...TERMINAL_COMMANDS,
]

/** The commands that work in this mode: in solo, those that need a room are left out. */
export function availableCommands(solo: boolean): CommandDef[] {
  return solo ? COMMANDS.filter((c) => c.roomOnly !== true) : COMMANDS
}

/** Every command, so that a room-only one can still be recognised (and refused) in solo. */
export const REGISTRY: Registry = { commands: COMMANDS, groups: GROUPS }

/** What help and completion offer right now. */
export function currentRegistry(): Registry {
  const solo = isSolo()
  return { commands: availableCommands(solo), groups: availableGroups(solo) }
}

/** The groups of room-only commands: typing one alone in solo is refused like its commands. */
export function isRoomOnlyGroup(id: GroupId): boolean {
  return !availableGroups(true).some((g) => g.id === id)
}

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

/**
 * One row per command: name and arguments (options are left to `help <command>`), then what it
 * does, a host tag, and its short forms. Two columns, so it stays readable in a narrow panel.
 */
function helpRows(group: GroupId): Cell[][] {
  const host = isHost()
  return availableCommands(isSolo())
    .filter((c) => c.group === group)
    .map((c): Cell[] => {
      const usage = usageLine(c)
        .slice(c.name.length)
        .replace(/\s*\[--[^\]]*\]/g, '')
        .trim()
      const aliases = c.aliases ?? []
      return [
        [
          { text: c.name, tone: 'cyan', fill: `${c.name} `, title: `Type ${c.name}` },
          ...(usage !== '' ? [' ', muted(usage)] : []),
        ],
        [
          c.hostOnly === true && !host ? muted(c.summary) : c.summary,
          ...(c.hostOnly === true ? [' ', { text: 'host', tone: 'yellow' } satisfies Seg] : []),
          ...(aliases.length > 0 ? [muted(`  · ${aliases.join(', ')}`)] : []),
        ],
      ]
    })
}

/** `tab` alone: the group's commands. */
export function groupHelp(print: Printer, id: GroupId): void {
  const group = GROUPS.find((g) => g.id === id)
  if (!group) return
  print.line({ text: group.title.toUpperCase(), tone: 'bold' })
  print.table(helpRows(id))
}

function help(print: Printer, words: string[]): void {
  const { commands, groups } = currentRegistry()
  if (words.length === 0) {
    print.line(
      bold('Codehop terminal'),
      muted(
        isSolo() ? '  drive your tabs from the keyboard' : '  drive the room from the keyboard',
      ),
    )
    print.blank()
    const rows: Cell[][] = []
    for (const g of groups) {
      if (rows.length > 0) rows.push([''])
      rows.push([{ text: g.title.toUpperCase(), tone: 'bold' }])
      rows.push(...helpRows(g.id))
    }
    print.table(rows)
    print.blank()
    print.line(
      muted('Click a command to type it. '),
      { text: 'help <command>', fill: 'help ' },
      muted(' explains one; '),
      cmd('keys'),
      muted(' lists the shortcuts.'),
    )
    return
  }
  const query = words.join(' ').toLowerCase()
  const group = groups.find(
    (g) => g.keyword === query || g.id === query || g.title.toLowerCase() === query,
  )
  const command =
    commands.find((c) => c.name === query) ??
    commands.find((c) => (c.aliases ?? []).includes(query))
  if (!command && group) {
    groupHelp(print, group.id)
    return
  }
  if (!command) {
    throw new CommandError(`no command named '${words.join(' ')}'`, [
      muted('See them all with '),
      cmd('help'),
    ])
  }
  print.line({ text: command.name, tone: 'cyan' }, muted('  '), command.summary)
  const rows: Seg[][] = [[muted('Usage'), usageLine(command)]]
  if (command.aliases?.length) rows.push([muted('Aliases'), command.aliases.join(', ')])
  if (command.hostOnly === true) rows.push([muted('Who'), { text: 'host only', tone: 'yellow' }])
  print.table(rows)
  if (command.flags?.length) {
    print.line(muted('Options'))
    print.table(
      command.flags.map((f) => [
        {
          text: `--${f.name}${f.short !== undefined ? `, -${f.short}` : ''}${f.value !== undefined ? ` <${f.value}>` : ''}`,
          tone: 'magenta',
        },
        f.summary,
      ]),
    )
  }
  for (const d of command.details ?? []) print.line(d)
  if (command.examples?.length) {
    print.line(muted('Examples'))
    for (const e of command.examples) print.line('  ', muted('$ '), { text: e, fill: e })
  }
}
