import { isMacPlatform } from '@/lib/shortcuts'
import {
  copyOutput,
  killOtherTerminals,
  killTerminal,
  newTerminal,
  saveOutput,
} from '@/lib/terminal/sessions'
import {
  MAX_SPLIT,
  clearLines,
  groupOf,
  joinSession,
  moveGroup,
  openFind,
  orderedSessions,
  setActiveSession,
  startRename,
  unsplitSession,
  updateSession,
  useTerminal,
  type TermColor,
} from '@/store/terminal'

/*
 * The actions on one terminal, shown both as its tab's right-click menu and as the panel's "…"
 * menu. Described once as data, drawn by either Radix menu (they share the same parts).
 */

export type MenuAction =
  | {
      kind: 'item'
      label: string
      icon?: string
      shortcut?: string
      onSelect: () => void
      disabled?: boolean
      danger?: boolean
      testId?: string
    }
  | { kind: 'sep' }
  | { kind: 'sub'; label: string; icon: string; children: MenuAction[]; testId?: string }
  | { kind: 'colors'; value: TermColor; onSelect: (c: TermColor) => void }
  | { kind: 'icons'; value: string; onSelect: (icon: string) => void }

/** Swatch background for each colour (`default` is drawn as an outline). */
export const COLOR_SWATCH: Record<TermColor, string> = {
  default: 'border border-fg/50 bg-transparent',
  red: 'bg-[var(--term-red)]',
  green: 'bg-[var(--term-green)]',
  yellow: 'bg-[var(--term-yellow)]',
  blue: 'bg-[var(--term-blue)]',
  magenta: 'bg-[var(--term-magenta)]',
  cyan: 'bg-[var(--term-cyan)]',
}

/** Text colour class for a session's icon and name. */
export const COLOR_TEXT: Record<TermColor, string> = {
  default: '',
  red: 'term-red',
  green: 'term-green',
  yellow: 'term-yellow',
  blue: 'term-blue',
  magenta: 'term-magenta',
  cyan: 'term-cyan',
}

export function colorLabel(c: TermColor): string {
  return c === 'default' ? 'No colour' : c.charAt(0).toUpperCase() + c.slice(1)
}

export function iconLabel(icon: string): string {
  return icon.replace(/-/g, ' ')
}

/** Everything one can do to a session. `onEditLabel` opens the name/colour/icon dialog. */
export function sessionActions(id: string, onEditLabel: (id: string) => void): MenuAction[] {
  const st = useTerminal.getState()
  const s = st.sessions[id]
  if (!s) return []
  const mac = isMacPlatform()
  const all = orderedSessions(st)
  const group = groupOf(id, st)
  const gIndex = group ? st.groups.indexOf(group) : -1
  const splitCount = group?.panes.length ?? 1
  const joinTargets = st.groups.filter((g) => g !== group && g.panes.length < MAX_SPLIT)
  return [
    {
      kind: 'item',
      label: 'Split terminal',
      icon: 'split-horizontal',
      shortcut: mac ? '⌃⇧5' : 'Ctrl+Shift+5',
      disabled: splitCount >= MAX_SPLIT,
      onSelect: () => {
        setActiveSession(id)
        newTerminal({}, true)
      },
      testId: 'term-menu-split',
    },
    ...(splitCount > 1
      ? [
          {
            kind: 'item',
            label: 'Unsplit terminal',
            icon: 'screen-full',
            onSelect: () => {
              unsplitSession(id)
              setActiveSession(id)
            },
          } satisfies MenuAction,
        ]
      : []),
    ...(joinTargets.length > 0
      ? [
          {
            kind: 'sub',
            label: 'Move into split with',
            icon: 'merge',
            children: joinTargets.map((g): MenuAction => ({
              kind: 'item',
              label: g.panes.map((p) => st.sessions[p]?.name ?? '').join(' + '),
              icon: st.sessions[g.panes[0] ?? '']?.icon ?? 'terminal',
              onSelect: () => {
                if (g.panes[0] !== undefined && joinSession(id, g.panes[0])) setActiveSession(id)
              },
            })),
          } satisfies MenuAction,
        ]
      : []),
    { kind: 'sep' },
    {
      kind: 'item',
      label: 'Rename…',
      icon: 'edit',
      shortcut: 'F2',
      onSelect: () => {
        // After the menu has closed and given focus back.
        setTimeout(() => {
          startRename(id)
        }, 0)
      },
      testId: 'term-menu-rename',
    },
    {
      kind: 'item',
      label: 'Edit label…',
      icon: 'tag',
      onSelect: () => {
        onEditLabel(id)
      },
      testId: 'term-menu-label',
    },
    {
      kind: 'sub',
      label: 'Change colour',
      icon: 'symbol-color',
      testId: 'term-menu-color',
      children: [
        {
          kind: 'colors',
          value: s.color,
          onSelect: (color) => {
            updateSession(id, { color })
          },
        },
      ],
    },
    {
      kind: 'sub',
      label: 'Change icon',
      icon: s.icon,
      testId: 'term-menu-icon',
      children: [
        {
          kind: 'icons',
          value: s.icon,
          onSelect: (icon) => {
            updateSession(id, { icon })
          },
        },
      ],
    },
    { kind: 'sep' },
    {
      kind: 'item',
      label: 'Find…',
      icon: 'search',
      shortcut: mac ? '⌃F' : 'Ctrl+F',
      onSelect: () => {
        setActiveSession(id)
        openFind(id)
      },
    },
    {
      kind: 'item',
      label: 'Copy all output',
      icon: 'copy',
      disabled: s.lines.length === 0,
      onSelect: () => {
        copyOutput(id)
      },
    },
    {
      kind: 'item',
      label: 'Save output as text…',
      icon: 'save',
      disabled: s.lines.length === 0,
      onSelect: () => {
        saveOutput(id)
      },
    },
    {
      kind: 'item',
      label: 'Clear',
      icon: 'clear-all',
      shortcut: mac ? '⌃L' : 'Ctrl+L',
      onSelect: () => {
        clearLines(id)
      },
    },
    { kind: 'sep' },
    {
      kind: 'item',
      label: 'Move up',
      icon: 'arrow-up',
      disabled: gIndex <= 0,
      onSelect: () => {
        moveGroup(gIndex, gIndex - 1)
      },
    },
    {
      kind: 'item',
      label: 'Move down',
      icon: 'arrow-down',
      disabled: gIndex < 0 || gIndex >= st.groups.length - 1,
      onSelect: () => {
        moveGroup(gIndex, gIndex + 1)
      },
    },
    { kind: 'sep' },
    {
      kind: 'item',
      label: 'Kill terminal',
      icon: 'trash',
      shortcut: 'Del',
      danger: true,
      onSelect: () => {
        killTerminal(id)
      },
      testId: 'term-menu-kill',
    },
    {
      kind: 'item',
      label: 'Kill other terminals',
      icon: 'close-all',
      danger: true,
      disabled: all.length < 2,
      onSelect: () => {
        killOtherTerminals(id)
      },
    },
  ]
}

/** Longest terminal name (the `terminal` commands check the same). */
export const MAX_TERMINAL_NAME = 40

/** Look of the terminal menus' popups. */
export const menuContentClass =
  'bg-widget text-fg border-widget-border z-50 max-h-[70vh] min-w-52 overflow-y-auto rounded-[5px] border py-1 text-[13px] shadow-lg'
