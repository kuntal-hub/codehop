import { DropdownMenu } from 'radix-ui'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { isMacPlatform } from '@/lib/shortcuts'
import {
  cycleTerminal,
  ensureTerminal,
  killAllTerminals,
  killTerminal,
  newTerminal,
} from '@/lib/terminal/sessions'
import { local } from '@/lib/storage'
import { cn } from '@/lib/utils'
import {
  FONT_SIZE,
  MAX_SESSIONS,
  MAX_SPLIT,
  openFind,
  orderedSessions,
  setFontSize,
  useTerminal,
} from '@/store/terminal'
import { LabelDialog, type LabelTarget } from './LabelDialog'
import { SessionPane } from './SessionPane'
import { menuContentClass, sessionActions, type MenuAction } from './menuModel'
import { MenuActions } from './sessionMenu'
import { draggedTerminal, dropIntoSplit } from './drag'
import { TerminalTabList, TerminalTabStrip } from './TerminalTabs'

/** Below this width the terminals are a row of tabs and splits show one at a time. */
const WIDE = 600
const LIST_WIDTH = { min: 120, max: 360, default: 180 }

function IconButton({
  icon,
  label,
  onClick,
  testId,
  disabled = false,
}: {
  icon: string
  label: string
  onClick: () => void
  testId?: string
  disabled?: boolean
}) {
  return (
    <Tooltip content={label} side="top">
      <button
        type="button"
        aria-label={label}
        data-testid={testId}
        disabled={disabled}
        onClick={onClick}
        className="text-fg hover:bg-list-hover flex size-[22px] items-center justify-center rounded-[5px] disabled:opacity-40 [@media(pointer:coarse)]:size-10"
      >
        <Codicon name={icon} />
      </button>
    </Tooltip>
  )
}

/** A header button that opens a menu (the "+" dropdown, "…"). */
function MenuButton({
  icon,
  label,
  actions,
  testId,
  narrow = false,
}: {
  icon: string
  label: string
  actions: () => MenuAction[]
  testId?: string
  narrow?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={label} side="top">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            data-testid={testId}
            className={cn(
              'text-fg hover:bg-list-hover data-[state=open]:bg-list-hover flex h-[22px] items-center justify-center rounded-[5px] [@media(pointer:coarse)]:h-10',
              narrow
                ? 'w-4 [@media(pointer:coarse)]:w-7'
                : 'w-[22px] [@media(pointer:coarse)]:w-10',
            )}
          >
            <Codicon name={icon} className={narrow ? 'text-[12px]!' : undefined} />
          </button>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={2}
          collisionPadding={8}
          className={menuContentClass}
          data-testid={testId !== undefined ? `${testId}-menu` : undefined}
        >
          {open && <MenuActions actions={actions()} context={false} />}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/**
 * The VS Code-style terminal panel: a header with actions, the terminals of the shown tab (split
 * side by side) and the list of terminals.
 */
export default function TerminalPanel({
  shown,
  onClose,
  maximized,
  onToggleMaximize,
}: {
  /** False while the panel is collapsed: it stays mounted (keeping what was typed) but hidden. */
  shown: boolean
  onClose: () => void
  maximized?: boolean
  onToggleMaximize?: () => void
}) {
  const rootRef = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  const [label, setLabel] = useState<LabelTarget | null>(null)
  const [listWidth, setListWidth] = useState(() => {
    const n = Number(local.get('terminal.tabsWidth'))
    return n >= LIST_WIDTH.min && n <= LIST_WIDTH.max ? n : LIST_WIDTH.default
  })
  const [dropping, setDropping] = useState(false)
  const sessions = useTerminal((s) => s.sessions)
  const groups = useTerminal((s) => s.groups)
  const activeId = useTerminal((s) => s.activeId)
  const fontSize = useTerminal((s) => s.fontSize)
  const mac = isMacPlatform()

  const wide = width >= WIDE
  const activeGroup = groups.find((g) => activeId !== null && g.panes.includes(activeId))
  const order = groups.flatMap((g) => g.panes)
  const count = order.length
  const splitFull = (activeGroup?.panes.length ?? 0) >= MAX_SPLIT
  const atLimit = count >= MAX_SESSIONS

  useEffect(() => {
    if (shown) ensureTerminal()
  }, [shown])

  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
    }
  }, [])

  const editLabel = (id: string) => {
    setLabel({ mode: 'edit', id })
  }

  function newActions(): MenuAction[] {
    const all = orderedSessions()
    return [
      {
        kind: 'item',
        label: 'New terminal',
        icon: 'add',
        shortcut: mac ? '⌃⇧`' : 'Ctrl+Shift+`',
        disabled: atLimit,
        onSelect: () => {
          newTerminal()
        },
        testId: 'term-new-plain',
      },
      {
        kind: 'item',
        label: 'New terminal with label…',
        icon: 'tag',
        disabled: atLimit,
        onSelect: () => {
          setLabel({ mode: 'new', split: false })
        },
        testId: 'term-new-label',
      },
      {
        kind: 'item',
        label: 'Split terminal',
        icon: 'split-horizontal',
        shortcut: mac ? '⌃⇧5' : 'Ctrl+Shift+5',
        disabled: atLimit || splitFull,
        onSelect: () => {
          newTerminal({}, true)
        },
      },
      {
        kind: 'item',
        label: 'Split terminal with label…',
        icon: 'tag',
        disabled: atLimit || splitFull,
        onSelect: () => {
          setLabel({ mode: 'new', split: true })
        },
      },
      ...(all.length > 0
        ? ([
            { kind: 'sep' },
            {
              kind: 'item',
              label: `Kill all terminals (${String(all.length)})`,
              icon: 'trash',
              danger: true,
              onSelect: killAllTerminals,
              testId: 'term-kill-all',
            },
          ] satisfies MenuAction[])
        : []),
    ]
  }

  function moreActions(): MenuAction[] {
    if (activeId === null) return []
    const size = useTerminal.getState().fontSize
    return [
      ...sessionActions(activeId, editLabel),
      { kind: 'sep' },
      {
        kind: 'sub',
        label: `Text size (${String(size)}px)`,
        icon: 'text-size',
        children: [
          {
            kind: 'item',
            label: 'Bigger',
            icon: 'zoom-in',
            shortcut: 'Ctrl+=',
            disabled: size >= FONT_SIZE.max,
            onSelect: () => {
              setFontSize(size + 1)
            },
          },
          {
            kind: 'item',
            label: 'Smaller',
            icon: 'zoom-out',
            shortcut: 'Ctrl+-',
            disabled: size <= FONT_SIZE.min,
            onSelect: () => {
              setFontSize(size - 1)
            },
          },
          {
            kind: 'item',
            label: 'Reset',
            icon: 'discard',
            shortcut: 'Ctrl+0',
            disabled: size === FONT_SIZE.default,
            onSelect: () => {
              setFontSize(FONT_SIZE.default)
            },
          },
        ],
      },
    ]
  }

  /** Terminal shortcuts that work anywhere in the panel. */
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing || label !== null) return
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey
    const done = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'Digit5') {
      done()
      newTerminal({}, true)
    } else if (
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.code === 'BracketRight' || e.code === 'BracketLeft')
    ) {
      done()
      cycleTerminal(e.code === 'BracketRight' ? 1 : -1)
    } else if (ctrl && (e.code === 'Equal' || e.code === 'NumpadAdd')) {
      done()
      setFontSize(fontSize + 1)
    } else if (ctrl && !e.shiftKey && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
      done()
      setFontSize(fontSize - 1)
    } else if (ctrl && !e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')) {
      done()
      setFontSize(FONT_SIZE.default)
    } else if (ctrl && !e.shiftKey && (e.key.toLowerCase() === 'f' || e.code === 'KeyF')) {
      if (activeId === null) return
      done()
      openFind(activeId)
    }
  }

  function startListResize(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const startX = e.clientX
    const start = listWidth
    let latest = start
    const move = (ev: globalThis.PointerEvent) => {
      latest = Math.min(LIST_WIDTH.max, Math.max(LIST_WIDTH.min, start - (ev.clientX - startX)))
      setListWidth(latest)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      local.set('terminal.tabsWidth', String(latest))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const panes = (
    <div
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1',
        dropping && 'ring-focus ring-2 ring-inset',
      )}
      onDragOver={(e) => {
        const id = draggedTerminal(e)
        if (id === null || !wide || id === activeId || splitFull) return
        if (activeGroup?.panes.includes(id) === true) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        setDropping(false)
        dropIntoSplit(e)
      }}
    >
      {/* One flat, keyed list: moving a terminal between splits keeps it mounted. */}
      {order.map((id) => {
        const inShown = activeGroup?.panes.includes(id) === true
        const visible = wide ? inShown : id === activeId
        const first = wide ? activeGroup?.panes[0] === id : true
        return (
          <div
            key={id}
            className={cn(
              'min-h-0 min-w-0 flex-1',
              visible ? 'flex' : 'hidden',
              visible && !first && 'border-border border-l',
            )}
          >
            <SessionPane
              id={id}
              panelShown={shown}
              visible={visible}
              active={id === activeId}
              split={wide && (activeGroup?.panes.length ?? 0) > 1}
            />
          </div>
        )
      })}
      {dropping && (
        <div className="bg-focus/10 text-fg-strong pointer-events-none absolute inset-0 flex items-center justify-center text-[13px]">
          Drop to split
        </div>
      )}
      {count === 0 && shown && (
        <div className="text-muted flex flex-1 items-center justify-center text-[13px]">
          <button
            type="button"
            className="text-link hover:underline"
            onClick={() => {
              newTerminal()
            }}
          >
            Open a terminal
          </button>
        </div>
      )}
    </div>
  )

  return (
    <section
      ref={rootRef}
      className={cn('bg-editor h-full min-h-0 flex-col', shown ? 'flex' : 'hidden')}
      style={{ '--term-font': `${String(fontSize)}px` } as CSSProperties}
      aria-label="Terminal"
      data-terminal
      data-testid="terminal-panel"
      onKeyDown={onKeyDown}
    >
      <header className="flex h-[35px] shrink-0 items-center justify-between gap-2 pr-2 pl-5 select-none [@media(pointer:coarse)]:h-11">
        <h2 className="text-fg-strong border-fg-strong flex h-[26px] items-center border-b text-[11px] tracking-wide uppercase">
          Terminal
        </h2>
        <div className="flex items-center gap-0.5">
          <div className="flex items-center">
            <IconButton
              icon="add"
              label={`New terminal (${mac ? '⌃⇧`' : 'Ctrl+Shift+`'})`}
              onClick={() => {
                newTerminal()
              }}
              disabled={atLimit}
              testId="terminal-new"
            />
            <MenuButton
              icon="chevron-down"
              label="New terminal options"
              actions={newActions}
              narrow
              testId="terminal-new-options"
            />
          </div>
          <IconButton
            icon="split-horizontal"
            label={`Split terminal (${mac ? '⌃⇧5' : 'Ctrl+Shift+5'})`}
            onClick={() => {
              newTerminal({}, true)
            }}
            disabled={atLimit || splitFull || count === 0}
            testId="terminal-split"
          />
          <IconButton
            icon="trash"
            label="Kill terminal"
            onClick={() => {
              if (activeId !== null) killTerminal(activeId)
            }}
            disabled={activeId === null}
            testId="terminal-kill"
          />
          <MenuButton
            icon="ellipsis"
            label="More actions"
            actions={moreActions}
            testId="terminal-more"
          />
          <span className="bg-border mx-1 h-4 w-px" aria-hidden />
          {onToggleMaximize && (
            <IconButton
              icon={maximized === true ? 'chevron-down' : 'chevron-up'}
              label={maximized === true ? 'Restore panel size' : 'Maximize panel size'}
              onClick={onToggleMaximize}
            />
          )}
          <IconButton
            icon="close"
            label="Hide terminal (Ctrl+`)"
            onClick={onClose}
            testId="terminal-close"
          />
        </div>
      </header>

      {!wide && count > 0 && (
        <TerminalTabStrip
          onEditLabel={editLabel}
          onNew={() => {
            newTerminal()
          }}
        />
      )}

      <div className="flex min-h-0 flex-1">
        {panes}
        {wide && count > 0 && (
          <div
            className="border-border relative flex shrink-0 flex-col border-l"
            style={{ width: listWidth }}
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the terminal list"
              onPointerDown={startListResize}
              onDoubleClick={() => {
                setListWidth(LIST_WIDTH.default)
                local.set('terminal.tabsWidth', String(LIST_WIDTH.default))
              }}
              className="hover:bg-focus absolute inset-y-0 -left-0.5 z-10 w-1 cursor-col-resize transition-colors"
            />
            <TerminalTabList onEditLabel={editLabel} />
          </div>
        )}
      </div>

      <LabelDialog
        target={label}
        onClose={() => {
          setLabel(null)
        }}
      />
      {/* Screen readers: say which terminal is shown. */}
      <span className="sr-only" aria-live="polite">
        {activeId !== null && sessions[activeId]
          ? `${sessions[activeId].name}, ${String(order.indexOf(activeId) + 1)} of ${String(count)}`
          : ''}
      </span>
    </section>
  )
}
