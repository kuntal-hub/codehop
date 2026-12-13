import { LIMITS, TAB_LANGUAGES, type TabLanguage, type TabMeta } from '@codeshare/shared'
import { useEffect, useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Tooltip } from '@/components/ui/tooltip'
import { closeTab, createTab, renameTab, setActiveTab } from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import { useTabs } from '@/store/tabs'
import { EditorActions } from './EditorActions'
import { useTabContext } from './useTabContext'

const LANGUAGE_ICON: Partial<Record<TabLanguage, string>> = {
  plaintext: 'file',
  markdown: 'markdown',
  json: 'json',
  shell: 'terminal',
  html: 'code',
  xml: 'code',
}

export function TabIcon({ language, className }: { language: TabLanguage; className?: string }) {
  return (
    <span title={TAB_LANGUAGES[language].label} className={cn('flex', className)}>
      <i
        aria-hidden
        className={cn('codicon', `codicon-${LANGUAGE_ICON[language] ?? 'file-code'}`)}
      />
    </span>
  )
}

/** VS Code-style editor tabs with a new-tab button and the active tab's actions on the right. */
export function TabStrip() {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [closing, setClosing] = useState<TabMeta | null>(null)
  const active = tabs.find((t) => t.id === activeId)
  const full = tabs.length >= LIMITS.maxTabs

  return (
    <div className="bg-tabs flex h-[35px] shrink-0 items-stretch max-[899px]:h-11">
      <div
        role="tablist"
        aria-label="Editor tabs"
        className="no-scrollbar flex min-w-0 flex-1 items-stretch overflow-x-auto"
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
        <Tooltip content={full ? `At most ${String(LIMITS.maxTabs)} tabs` : 'New tab'}>
          <button
            type="button"
            aria-label="New tab"
            disabled={full}
            onClick={() => {
              createTab()
            }}
            className="text-tab-fg hover:text-tab-active-fg flex w-9 shrink-0 items-center justify-center disabled:opacity-40"
          >
            <Codicon name="add" />
          </button>
        </Tooltip>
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
        title={`Close ${closing?.title ?? 'tab'} for everyone?`}
        description="The tab and its content are removed for everyone in the room. This can't be undone."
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
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  const tooltip = (
    <span>
      {tab.title} · {TAB_LANGUAGES[tab.language].label}
      <br />
      Owner: {ctx.ownerName}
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
      <TabIcon language={tab.language} className="text-[14px] opacity-80" />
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
