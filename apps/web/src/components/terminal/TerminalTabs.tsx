import { useState, type KeyboardEvent } from 'react'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { killTerminal, newTerminal } from '@/lib/terminal/sessions'
import { cn } from '@/lib/utils'
import {
  groupOf,
  moveGroup,
  requestTerminalFocus,
  setActiveSession,
  startRename,
  updateSession,
  useTerminal,
} from '@/store/terminal'
import { draggedTerminal, endTerminalDrag, startTerminalDrag } from './drag'
import { COLOR_TEXT, MAX_TERMINAL_NAME } from './menuModel'
import { SessionContextMenu } from './sessionMenu'

/*
 * The list of terminals: a column on the right of the panel (as in VS Code), or a row of tabs on
 * narrow screens. Click to switch, double-click or F2 to rename, Delete to kill, drag to reorder
 * (or drop onto the terminal area to split), right-click for everything else.
 */

type SplitPos = 'none' | 'first' | 'middle' | 'last'

/** Focuses the next or previous tab (roving focus) and shows its terminal. */
function moveTabFocus(from: HTMLElement, dir: 1 | -1): void {
  const tabs = [
    ...(from.closest('[role=tablist]')?.querySelectorAll<HTMLElement>('[role=tab]') ?? []),
  ]
  const next = tabs[tabs.indexOf(from) + dir]
  if (!next) return
  next.focus()
  const id = next.dataset.session
  if (id !== undefined) setActiveSession(id, false)
}

function RenameInput({ id, initial }: { id: string; initial: string }) {
  const [value, setValue] = useState(initial)
  const finish = (save: boolean) => {
    const name = value.replace(/\s+/g, ' ').trim()
    if (save && name !== '' && name !== initial) updateSession(id, { name })
    startRename(null)
    requestTerminalFocus()
  }
  return (
    <input
      autoFocus
      value={value}
      maxLength={MAX_TERMINAL_NAME}
      aria-label="Terminal name"
      data-testid="terminal-rename-input"
      onFocus={(e) => {
        e.currentTarget.select()
      }}
      onChange={(e) => {
        setValue(e.target.value)
      }}
      onClick={(e) => {
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        else if (e.key === 'Escape') finish(false)
      }}
      onBlur={() => {
        finish(true)
      }}
      className="bg-input text-input-fg border-focus h-[20px] min-w-0 flex-1 rounded-[2px] border px-1 text-[13px] outline-none"
    />
  )
}

function TabAction({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: string
  label: string
  onClick: () => void
  testId?: string
}) {
  return (
    <Tooltip content={label} side="top">
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        data-testid={testId}
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
        className="hover:bg-list-hover flex size-5 shrink-0 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:size-8"
      >
        <Codicon name={icon} className="text-[14px]!" />
      </button>
    </Tooltip>
  )
}

function TabItem({
  id,
  vertical,
  split,
  onEditLabel,
  dropBefore,
  onDragTarget,
}: {
  id: string
  vertical: boolean
  split: SplitPos
  onEditLabel: (id: string) => void
  dropBefore: boolean
  onDragTarget: (id: string | null) => void
}) {
  const session = useTerminal((s) => s.sessions[id])
  const active = useTerminal((s) => s.activeId === id)
  /** In the split on screen (but not the focused pane). */
  const shown = useTerminal(
    (s) => s.activeId !== null && groupOf(s.activeId, s)?.panes.includes(id) === true,
  )
  const renaming = useTerminal((s) => s.renamingId === id)
  if (!session) return null

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return
    switch (e.key) {
      case 'F2':
        e.preventDefault()
        startRename(id)
        return
      case 'Delete':
        e.preventDefault()
        killTerminal(id)
        return
      case 'Enter':
      case ' ':
        e.preventDefault()
        setActiveSession(id)
        return
      case vertical ? 'ArrowDown' : 'ArrowRight':
        e.preventDefault()
        moveTabFocus(e.currentTarget, 1)
        return
      case vertical ? 'ArrowUp' : 'ArrowLeft':
        e.preventDefault()
        moveTabFocus(e.currentTarget, -1)
        return
    }
  }

  const label = `${session.name}${session.busy ? ' (running)' : ''}${session.unseen ? ' (new output)' : ''}`

  return (
    <SessionContextMenu id={id} onEditLabel={onEditLabel}>
      <div
        role="tab"
        aria-selected={active}
        aria-label={label}
        tabIndex={active ? 0 : -1}
        data-session={id}
        data-testid="terminal-tab"
        data-active={active || undefined}
        draggable={!renaming}
        onDragStart={(e) => {
          startTerminalDrag(e, id)
        }}
        onDragEnd={() => {
          endTerminalDrag()
          onDragTarget(null)
        }}
        onDragOver={(e) => {
          const from = draggedTerminal(e)
          if (from === null || from === id) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          onDragTarget(id)
        }}
        onDragLeave={() => {
          onDragTarget(null)
        }}
        onDrop={(e) => {
          const from = draggedTerminal(e)
          endTerminalDrag()
          onDragTarget(null)
          if (from === null || from === id) return
          e.preventDefault()
          const st = useTerminal.getState()
          const a = groupOf(from, st)
          const b = groupOf(id, st)
          if (!a || !b || a === b) return
          moveGroup(st.groups.indexOf(a), st.groups.indexOf(b))
        }}
        onClick={() => {
          setActiveSession(id)
        }}
        onDoubleClick={() => {
          startRename(id)
        }}
        onKeyDown={onKeyDown}
        className={cn(
          'group/tab relative flex shrink-0 cursor-pointer items-center gap-1.5 text-[13px] outline-none select-none',
          'focus-visible:outline-focus focus-visible:-outline-offset-1 focus-visible:outline-1',
          vertical
            ? 'h-[22px] pr-1 pl-2 [@media(pointer:coarse)]:h-9'
            : 'border-border h-full max-w-48 border-r px-2.5',
          active
            ? vertical
              ? 'bg-list-active text-fg-strong'
              : 'bg-editor text-fg-strong'
            : shown && vertical
              ? 'bg-list-hover/60'
              : 'text-fg hover:bg-list-hover',
        )}
      >
        {dropBefore && (
          <span
            aria-hidden
            className={cn(
              'bg-focus absolute',
              vertical ? 'inset-x-0 top-0 h-0.5' : 'inset-y-0 left-0 w-0.5',
            )}
          />
        )}
        {!vertical && active && (
          <span aria-hidden className="bg-focus absolute inset-x-0 top-0 h-px" />
        )}
        {vertical && split !== 'none' && (
          <span
            aria-hidden
            className="term-muted -mr-0.5 w-3 shrink-0 font-mono text-[12px] leading-none"
          >
            {split === 'first' ? '┌' : split === 'last' ? '└' : '├'}
          </span>
        )}
        <Codicon name={session.icon} className={cn('shrink-0', COLOR_TEXT[session.color])} />
        {renaming ? (
          <RenameInput id={id} initial={session.name} />
        ) : (
          <span className="min-w-0 flex-1 truncate" data-testid="terminal-tab-name">
            {session.name}
          </span>
        )}
        {session.busy && (
          <Codicon
            name="loading"
            className="codicon-modifier-spin term-muted shrink-0 text-[12px]!"
            aria-label="Running a command"
          />
        )}
        {session.unseen && (
          <span
            className="bg-focus size-1.5 shrink-0 rounded-full"
            aria-hidden
            data-testid="terminal-tab-unseen"
          />
        )}
        {!renaming && (
          <span
            className={cn(
              'flex shrink-0 items-center',
              vertical
                ? 'hidden group-hover/tab:flex group-focus-within/tab:flex [@media(pointer:coarse)]:flex'
                : active
                  ? 'flex'
                  : 'invisible group-hover/tab:visible [@media(pointer:coarse)]:visible',
            )}
          >
            {vertical && (
              <TabAction
                icon="split-horizontal"
                label="Split terminal"
                onClick={() => {
                  setActiveSession(id)
                  newTerminal({}, true)
                }}
              />
            )}
            <TabAction
              icon={vertical ? 'trash' : 'close'}
              label="Kill terminal"
              testId="terminal-tab-kill"
              onClick={() => {
                killTerminal(id)
              }}
            />
          </span>
        )}
      </div>
    </SessionContextMenu>
  )
}

function useTabEntries(): { id: string; split: SplitPos }[] {
  const groups = useTerminal((s) => s.groups)
  return groups.flatMap((g) =>
    g.panes.map((id, i) => ({
      id,
      split:
        g.panes.length < 2
          ? 'none'
          : i === 0
            ? 'first'
            : i === g.panes.length - 1
              ? 'last'
              : 'middle',
    })),
  )
}

/** VS Code's terminal tabs: a column beside the terminals. */
export function TerminalTabList({ onEditLabel }: { onEditLabel: (id: string) => void }) {
  const entries = useTabEntries()
  const [dropOn, setDropOn] = useState<string | null>(null)
  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label="Terminals"
      data-testid="terminal-tabs"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto py-0.5"
      onDoubleClick={(e) => {
        // Double-click on the empty space opens a terminal, as in VS Code.
        if (e.target === e.currentTarget) newTerminal()
      }}
    >
      {entries.map((e) => (
        <TabItem
          key={e.id}
          id={e.id}
          vertical
          split={e.split}
          onEditLabel={onEditLabel}
          dropBefore={dropOn === e.id}
          onDragTarget={setDropOn}
        />
      ))}
    </div>
  )
}

/** Narrow screens: the terminals as a row of tabs above the terminal. */
export function TerminalTabStrip({
  onEditLabel,
  onNew,
}: {
  onEditLabel: (id: string) => void
  onNew: () => void
}) {
  const entries = useTabEntries()
  const [dropOn, setDropOn] = useState<string | null>(null)
  return (
    <div className="border-border bg-tabs flex h-[35px] shrink-0 border-b [@media(pointer:coarse)]:h-11">
      <div
        role="tablist"
        aria-orientation="horizontal"
        aria-label="Terminals"
        data-testid="terminal-tabs"
        className="no-scrollbar flex min-w-0 overflow-x-auto"
      >
        {entries.map((e) => (
          <TabItem
            key={e.id}
            id={e.id}
            vertical={false}
            split={e.split}
            onEditLabel={onEditLabel}
            dropBefore={dropOn === e.id}
            onDragTarget={setDropOn}
          />
        ))}
      </div>
      <button
        type="button"
        aria-label="New terminal"
        onClick={onNew}
        className="text-fg hover:bg-list-hover flex w-9 shrink-0 items-center justify-center [@media(pointer:coarse)]:w-11"
      >
        <Codicon name="add" />
      </button>
    </div>
  )
}
