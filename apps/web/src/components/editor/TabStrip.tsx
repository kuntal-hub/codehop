import { LIMITS, TAB_LANGUAGES, type TabMeta } from '@codehop/shared'
import { useEffect, useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Tooltip } from '@/components/ui/tooltip'
import {
  closeTab,
  pickAndOpenFiles,
  renameTab,
  setActiveTab,
  startNewFile,
} from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { EditorActions } from './EditorActions'
import { NewFileInput } from './NewFileInput'
import { TabIcon } from './TabIcon'
import { useTabContext } from './useTabContext'

/** VS Code-style editor tabs with a new-tab button and the active tab's actions on the right. */
export function TabStrip() {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const naming = useTabs((s) => s.newFileIn === 'tabs')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [closing, setClosing] = useState<TabMeta | null>(null)
  const active = tabs.find((t) => t.id === activeId)
  const full = tabs.length >= LIMITS.maxTabs
  const solo = useWorkspace((s) => s.mode === 'solo')

  return (
    <div className="bg-tabs flex h-[35px] shrink-0 items-stretch max-[899px]:h-11">
      <div
        role="tablist"
        aria-label="Editor tabs"
        // scroll-pr: a tab scrolled into view stops clear of the pinned buttons (2 × w-9).
        className="no-scrollbar flex min-w-0 flex-1 scroll-pr-18 items-stretch overflow-x-auto"
      >
        {tabs.map((tab) => (
          <EditorTab
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            renaming={tab.id === renamingId}
            onRename={() => {
              setRenamingId(tab.id)
            }}
            onRenameDone={() => {
              setRenamingId(null)
            }}
            onClose={() => {
              setClosing(tab)
            }}
          />
        ))}
        {naming && (
          // The tab-to-be, named before it exists (VS Code's explorer does the same for files).
          <div className="bg-tab-active border-border flex h-full w-52 shrink-0 items-center border-r px-2 shadow-[inset_0_1px_0_var(--vsc-focus)]">
            <NewFileInput className="w-full" />
          </div>
        )}
        {/* Pinned to the strip's right edge once the tabs overflow (tabs scroll under it), so a
            narrow screen never shows these buttons cut in half or scrolled out of reach. */}
        <div className="bg-tabs sticky right-0 z-10 flex shrink-0 items-stretch">
          <Tooltip content={full ? `At most ${String(LIMITS.maxTabs)} tabs` : 'New tab'}>
            <button
              type="button"
              aria-label="New tab"
              disabled={full}
              onMouseDown={(e) => {
                // Keep the name box open (it would cancel on blur) when + is pressed again.
                if (naming) e.preventDefault()
              }}
              onClick={() => {
                startNewFile('tabs')
              }}
              className="text-tab-fg hover:text-tab-active-fg flex w-9 shrink-0 items-center justify-center disabled:opacity-40"
            >
              <Codicon name="add" />
            </button>
          </Tooltip>
          <Tooltip content={full ? `At most ${String(LIMITS.maxTabs)} tabs` : 'Open File…'}>
            <button
              type="button"
              aria-label="Open file"
              data-testid="tabstrip-open-file"
              disabled={full}
              onClick={pickAndOpenFiles}
              className="text-tab-fg hover:text-tab-active-fg flex w-9 shrink-0 items-center justify-center disabled:opacity-40"
            >
              <Codicon name="folder-opened" />
            </button>
          </Tooltip>
        </div>
      </div>
      {active && (
        <EditorActions
          tab={active}
          onRename={() => {
            setRenamingId(active.id)
          }}
          onClose={() => {
            setClosing(active)
          }}
        />
      )}
      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(open) => {
          if (!open) setClosing(null)
        }}
        title={`Close ${closing?.title ?? 'tab'}${solo ? '' : ' for everyone'}?`}
        description={
          solo
            ? "The tab and its content are deleted from this device. This can't be undone."
            : "The tab and its content are removed for everyone in the room. This can't be undone."
        }
        confirmLabel="Close tab"
        onConfirm={() => {
          if (closing) closeTab(closing)
          setClosing(null)
        }}
      />
    </div>
  )
}

function EditorTab({
  tab,
  active,
  renaming,
  onRename,
  onRenameDone,
  onClose,
}: {
  tab: TabMeta
  active: boolean
  renaming: boolean
  onRename: () => void
  onRenameDone: () => void
  onClose: () => void
}) {
  const ctx = useTabContext(tab)
  const solo = useWorkspace((s) => s.mode === 'solo')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  const tooltip = (
    <span>
      {tab.title} · {TAB_LANGUAGES[tab.language].label}
      {!solo && (
        <>
          <br />
          Owner: {ctx.ownerName}
        </>
      )}
      {ctx.locked && (
        <>
          <br />
          Locked by {ctx.ownerName}
        </>
      )}
    </span>
  )

  return (
    <div
      ref={ref}
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      data-testid="editor-tab"
      data-locked={ctx.locked}
      onClick={() => {
        setActiveTab(tab.id)
      }}
      onDoubleClick={() => {
        if (ctx.canRename) onRename()
      }}
      onAuxClick={(e) => {
        if (e.button === 1 && ctx.canClose) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'F2' && ctx.canRename) onRename()
      }}
      className={cn(
        'group border-border flex h-full max-w-56 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 border-r pr-1 pl-2.5 text-[13px] select-none',
        active
          ? 'bg-tab-active text-tab-active-fg shadow-[inset_0_1px_0_var(--vsc-focus)]'
          : 'bg-tab text-tab-fg hover:text-tab-active-fg',
      )}
    >
      <TabIcon name={tab.title} language={tab.language} />
      {renaming ? (
        <RenameInput tab={tab} onDone={onRenameDone} />
      ) : (
        <Tooltip content={tooltip}>
          <span className="truncate" data-testid="editor-tab-title">
            {tab.title}
          </span>
        </Tooltip>
      )}
      {ctx.locked && (
        <Codicon name="lock" className="text-[12px]" label={`Locked by ${ctx.ownerName}`} />
      )}
      {ctx.canClose ? (
        <button
          type="button"
          aria-label={`Close ${tab.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
          className={cn(
            'hover:bg-list-hover flex size-5 shrink-0 items-center justify-center rounded-[3px]',
            active ? 'visible' : 'invisible group-hover:visible',
          )}
        >
          <Codicon name="close" className="text-[14px]" />
        </button>
      ) : (
        <span className="size-5 shrink-0" />
      )}
    </div>
  )
}

function RenameInput({ tab, onDone }: { tab: TabMeta; onDone: () => void }) {
  const [value, setValue] = useState(tab.title)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.focus()
    // Select the name without its extension, like VS Code.
    const dot = tab.title.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : tab.title.length)
  }, [tab.title])

  const commit = () => {
    renameTab(tab, value)
    onDone()
  }

  return (
    <input
      ref={ref}
      aria-label="Tab name"
      value={value}
      maxLength={LIMITS.maxTabTitleLength}
      onChange={(e) => {
        setValue(e.target.value)
      }}
      onClick={(e) => {
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') onDone()
      }}
      onBlur={commit}
      className="bg-input text-input-fg outline-focus w-32 min-w-0 rounded-[2px] px-1 text-[13px] outline-1"
    />
  )
}
