import { create } from 'zustand'
import type { ReplyNumbers } from '@/lib/chat/replyNumbers'
import { local } from '@/lib/storage'
import type { CommandStatus, Line, Seg } from '@/lib/terminal/types'

/*
 * Terminal sessions, like VS Code's: each has its own output, running command and label (name,
 * colour, icon). Sessions live in groups; a group with several sessions shows them side by side
 * (a split). The command history is shared by every session.
 */

/** Older lines are dropped past this, like a terminal's scrollback. */
const MAX_LINES = 2000
const MAX_HISTORY = 200
/** Sessions side by side in one group. */
export const MAX_SPLIT = 4
export const MAX_SESSIONS = 20

export const TERM_COLORS = ['default', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const
export type TermColor = (typeof TERM_COLORS)[number]

/** Codicons offered for a terminal's label. */
export const TERM_ICONS = [
  'terminal',
  'terminal-bash',
  'terminal-powershell',
  'terminal-cmd',
  'terminal-linux',
  'terminal-ubuntu',
  'code',
  'rocket',
  'zap',
  'flame',
  'star-full',
  'heart',
  'bug',
  'beaker',
  'gear',
  'tools',
  'globe',
  'cloud',
  'comment-discussion',
  'person',
  'organization',
  'lock',
  'key',
  'eye',
  'bell',
  'book',
  'database',
  'server',
  'package',
  'pulse',
  'coffee',
] as const

export const FONT_SIZE = { min: 10, max: 24, default: 13 } as const

export interface Session {
  id: string
  name: string
  color: TermColor
  icon: string
  lines: Line[]
  /** A command is running: the prompt is hidden until it ends (Ctrl+C stops it). */
  busy: boolean
  /** A yes/no question waiting for an answer. */
  question: Seg[] | null
  /** The running command reads what is typed (the live chat): the prompt stays. */
  live: boolean
  /** New output arrived while the session wasn't on screen. */
  unseen: boolean
}

export interface Group {
  id: string
  /** Session ids, left to right. */
  panes: string[]
}

interface TerminalState {
  sessions: Record<string, Session>
  groups: Group[]
  /** The focused session (always in the shown group). */
  activeId: string | null
  /**
   * Commands typed, oldest first. Kept in memory only: a line can hold a chat message, and nothing
   * but preferences goes to localStorage.
   */
  history: string[]
  /** Text to put in a session's prompt (a clicked `fill` link), consumed by its input. */
  fill: { id: string; text: string } | null
  /** Bumped to ask the active session's input to take focus. */
  focusRequest: number
  /** The session whose label is being edited in place. */
  renamingId: string | null
  /** The session whose find widget should open. */
  findRequest: { id: string; text: string; n: number } | null
  fontSize: number
  /** Sessions where a reply is being typed: the reply numbers as they were when it was started. */
  replyPins: Record<string, ReplyNumbers>
}

// ---------------------------------------------------------------------------
// Saved layout (labels only, never output): restored after a reload
// ---------------------------------------------------------------------------

interface SavedSession {
  name: string
  color: TermColor
  icon: string
}

function loadLayout(): SavedSession[][] {
  try {
    const raw = local.get('terminal.layout')
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((g): g is unknown[] => Array.isArray(g))
      .map((g) =>
        g
          .filter((s): s is SavedSession => {
            const v = s as Partial<SavedSession> | null
            return (
              typeof v?.name === 'string' &&
              TERM_COLORS.includes(v.color as TermColor) &&
              typeof v.icon === 'string' &&
              (TERM_ICONS as readonly string[]).includes(v.icon)
            )
          })
          .slice(0, MAX_SPLIT),
      )
      .filter((g) => g.length > 0)
      .slice(0, MAX_SESSIONS)
  } catch {
    return []
  }
}

function loadFontSize(): number {
  const n = Number(local.get('terminal.fontSize'))
  return Number.isInteger(n) && n >= FONT_SIZE.min && n <= FONT_SIZE.max ? n : FONT_SIZE.default
}

let nextSession = 1
let nextGroup = 1
let nextLine = 1

function makeSession(label: Partial<SavedSession>, existing: Session[]): Session {
  const id = `s${String(nextSession++)}`
  return {
    id,
    name: label.name ?? defaultName(existing),
    color: label.color ?? 'default',
    icon: label.icon ?? 'terminal',
    lines: [],
    busy: false,
    question: null,
    live: false,
    unseen: false,
  }
}

/** `Terminal 1`, `Terminal 2`… the first number not taken. */
function defaultName(existing: Session[]): string {
  const taken = new Set(existing.map((s) => s.name.toLowerCase()))
  for (let n = 1; ; n++) {
    const name = `Terminal ${String(n)}`
    if (!taken.has(name.toLowerCase())) return name
  }
}

function initialState(): Pick<TerminalState, 'sessions' | 'groups' | 'activeId'> {
  const sessions: Record<string, Session> = {}
  const groups: Group[] = []
  for (const saved of loadLayout()) {
    const panes: string[] = []
    for (const label of saved) {
      const s = makeSession(label, Object.values(sessions))
      sessions[s.id] = s
      panes.push(s.id)
    }
    groups.push({ id: `g${String(nextGroup++)}`, panes })
  }
  return { sessions, groups, activeId: groups[0]?.panes[0] ?? null }
}

export const useTerminal = create<TerminalState>(() => ({
  ...initialState(),
  history: [],
  fill: null,
  focusRequest: 0,
  renamingId: null,
  findRequest: null,
  fontSize: loadFontSize(),
  replyPins: {},
}))

// Save the labels and layout whenever they change.
let savedLayout = ''
useTerminal.subscribe((s) => {
  const layout = JSON.stringify(
    s.groups.map((g) =>
      g.panes.flatMap((id) => {
        const x = s.sessions[id]
        return x ? [{ name: x.name, color: x.color, icon: x.icon }] : []
      }),
    ),
  )
  if (layout === savedLayout) return
  savedLayout = layout
  local.set('terminal.layout', layout)
})

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Every session in on-screen order (groups top to bottom, panes left to right). */
export function orderedSessions(s = useTerminal.getState()): Session[] {
  return s.groups.flatMap((g) => g.panes.flatMap((id) => s.sessions[id] ?? []))
}

export function groupOf(id: string, s = useTerminal.getState()): Group | undefined {
  return s.groups.find((g) => g.panes.includes(id))
}

export function activeGroup(s = useTerminal.getState()): Group | undefined {
  return s.activeId === null ? undefined : groupOf(s.activeId, s)
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function patchSession(id: string, patch: (s: Session) => Partial<Session>): void {
  useTerminal.setState((st) => {
    const cur = st.sessions[id]
    if (!cur) return st
    return { sessions: { ...st.sessions, [id]: { ...cur, ...patch(cur) } } }
  })
}

/**
 * Adds a session: in a new group at the end (as in VS Code), or (`split`) next to the active one.
 * Returns its id, or null when the limit is reached.
 */
export function addSession(label: Partial<SavedSession> = {}, split = false): string | null {
  const st = useTerminal.getState()
  const all = Object.values(st.sessions)
  if (all.length >= MAX_SESSIONS) return null
  const group = activeGroup(st)
  if (split && group && group.panes.length >= MAX_SPLIT) return null
  const session = makeSession(label, all)
  let groups: Group[]
  if (split && group) {
    const at = group.panes.indexOf(st.activeId ?? '') + 1
    groups = st.groups.map((g) =>
      g.id === group.id
        ? { ...g, panes: [...g.panes.slice(0, at), session.id, ...g.panes.slice(at)] }
        : g,
    )
  } else {
    groups = [...st.groups, { id: `g${String(nextGroup++)}`, panes: [session.id] }]
  }
  useTerminal.setState({
    sessions: { ...st.sessions, [session.id]: session },
    groups,
    activeId: session.id,
    focusRequest: st.focusRequest + 1,
  })
  return session.id
}

/** Removes a session (its running command must be stopped first, see sessions.ts). */
export function removeSession(id: string): void {
  useTerminal.setState((st) => {
    if (!st.sessions[id]) return st
    const { [id]: _gone, ...sessions } = st.sessions
    const order = orderedSessions(st).map((s) => s.id)
    const group = groupOf(id, st)
    const groups = st.groups
      .map((g) => (g === group ? { ...g, panes: g.panes.filter((p) => p !== id) } : g))
      .filter((g) => g.panes.length > 0)
    let activeId = st.activeId
    if (activeId === id) {
      // Prefer a neighbour in the same split, then the next session, then the previous one.
      const sibling = group?.panes.filter((p) => p !== id)
      const i = order.indexOf(id)
      activeId =
        (sibling && sibling.length > 0
          ? sibling[Math.max(0, (group?.panes.indexOf(id) ?? 0) - 1)]
          : (order[i + 1] ?? order[i - 1])) ?? null
    }
    return {
      sessions,
      groups,
      activeId,
      renamingId: st.renamingId === id ? null : st.renamingId,
    }
  })
}

export function setActiveSession(id: string, focus = true): void {
  useTerminal.setState((st) => {
    const s = st.sessions[id]
    if (!s) return st
    return {
      activeId: id,
      sessions: s.unseen ? { ...st.sessions, [id]: { ...s, unseen: false } } : st.sessions,
      focusRequest: focus ? st.focusRequest + 1 : st.focusRequest,
    }
  })
  // The whole group comes on screen: its other panes are seen too.
  for (const p of groupOf(id)?.panes ?? []) {
    if (useTerminal.getState().sessions[p]?.unseen === true)
      patchSession(p, () => ({ unseen: false }))
  }
}

export function updateSession(id: string, label: Partial<SavedSession>): void {
  patchSession(id, () => label)
}

export function setSessionBusy(id: string, busy: boolean): void {
  patchSession(id, () => (busy ? { busy } : { busy, question: null, live: false }))
}

export function setSessionLive(id: string, live: boolean): void {
  patchSession(id, () => ({ live }))
}

export function setSessionQuestion(id: string, question: Seg[] | null): void {
  patchSession(id, () => ({ question }))
}

/** Moves a whole group (a tab in the list) to another position. */
export function moveGroup(from: number, to: number): void {
  useTerminal.setState((st) => {
    const g = st.groups[from]
    if (!g || to < 0 || to >= st.groups.length || from === to) return st
    const rest = st.groups.filter((_, i) => i !== from)
    return { groups: [...rest.slice(0, to), g, ...rest.slice(to)] }
  })
}

/** Takes a session out of its split into a group of its own, right after it. */
export function unsplitSession(id: string): void {
  useTerminal.setState((st) => {
    const group = groupOf(id, st)
    if (!group || group.panes.length < 2) return st
    const at = st.groups.indexOf(group)
    const kept = { ...group, panes: group.panes.filter((p) => p !== id) }
    const alone = { id: `g${String(nextGroup++)}`, panes: [id] }
    return {
      groups: [...st.groups.slice(0, at), kept, alone, ...st.groups.slice(at + 1)],
    }
  })
}

/** Puts a session into the split of another one. */
export function joinSession(id: string, targetId: string): boolean {
  const st = useTerminal.getState()
  const target = groupOf(targetId, st)
  if (!target || target.panes.includes(id) || target.panes.length >= MAX_SPLIT) return false
  useTerminal.setState({
    groups: st.groups
      .map((g) =>
        g === target
          ? { ...g, panes: [...g.panes, id] }
          : { ...g, panes: g.panes.filter((p) => p !== id) },
      )
      .filter((g) => g.panes.length > 0),
  })
  return true
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewLine = DistributiveOmit<Line, 'id'>

/** Adds lines to a session; returns the id of the last one. */
export function appendLines(id: string, lines: NewLine[]): number {
  if (lines.length === 0) return 0
  const withIds = lines.map((l) => ({ ...l, id: nextLine++ }))
  const onScreen = activeGroup()?.panes.includes(id) === true
  patchSession(id, (s) => {
    const all = [...s.lines, ...withIds]
    return {
      lines: all.length > MAX_LINES ? all.slice(all.length - MAX_LINES) : all,
      unseen: s.unseen || !onScreen,
    }
  })
  return nextLine - 1
}

/** Clears a session's "new output" mark (e.g. a command's own reply as it switched away). */
export function markSeen(id: string): void {
  if (useTerminal.getState().sessions[id]?.unseen === true)
    patchSession(id, () => ({ unseen: false }))
}

export function setEchoStatus(sessionId: string, lineId: number, status: CommandStatus): void {
  patchSession(sessionId, (s) => ({
    lines: s.lines.map((l) => (l.id === lineId && l.kind === 'echo' ? { ...l, status } : l)),
  }))
}

export function clearLines(id: string): void {
  patchSession(id, () => ({ lines: [] }))
}

/** After clearing the chat: removes the lines, in every session, of messages not in `shown`. */
export function keepChatLines(shown: ReadonlySet<string>): void {
  for (const id of Object.keys(useTerminal.getState().sessions)) {
    patchSession(id, (s) => ({
      lines: s.lines.filter((l) => l.kind !== 'text' || l.chat === undefined || shown.has(l.chat)),
    }))
  }
}

/** Holds a session's reply numbers still (while a reply is typed there), or lets them go (null). */
export function setReplyPins(id: string, numbers: ReplyNumbers | null): void {
  useTerminal.setState((s) => {
    const { [id]: _old, ...others } = s.replyPins
    return { replyPins: numbers ? { ...others, [id]: numbers } : others }
  })
}

// ---------------------------------------------------------------------------
// History, prompt and view settings
// ---------------------------------------------------------------------------

export function pushHistory(entry: string): void {
  useTerminal.setState((s) => {
    if (s.history.at(-1) === entry) return s
    return { history: [...s.history, entry].slice(-MAX_HISTORY) }
  })
}

export function clearHistory(): void {
  useTerminal.setState({ history: [] })
}

export function fillPrompt(id: string, text: string): void {
  useTerminal.setState((s) => ({ fill: { id, text }, focusRequest: s.focusRequest + 1 }))
}

export function requestTerminalFocus(): void {
  useTerminal.setState((s) => ({ focusRequest: s.focusRequest + 1 }))
}

export function startRename(id: string | null): void {
  useTerminal.setState({ renamingId: id })
}

export function openFind(id: string, text = ''): void {
  useTerminal.setState((s) => ({ findRequest: { id, text, n: (s.findRequest?.n ?? 0) + 1 } }))
}

export function setFontSize(size: number): number {
  const n = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(size)))
  local.set('terminal.fontSize', String(n))
  useTerminal.setState({ fontSize: n })
  return n
}
