import type { TabMeta } from '@codehop/shared'
import { lazy, Suspense, type ReactNode } from 'react'
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import type { TabDoc } from '@/lib/collab/collab'
import { useTabDoc } from '@/lib/collab/useTabDoc'
import { layoutStorage } from '@/lib/storage'
import { canCreateTab, pickAndOpenFiles, setTabLocked, startNewFile } from '@/lib/tabs/tabActions'
import { useTouchDevice } from '@/lib/useMediaQuery'
import { useMarkdownPreview } from '@/store/markdownPreview'
import { usePrefs } from '@/store/prefs'
import { useTabs } from '@/store/tabs'
import { FileDropZone } from './FileDropZone'
import { PreviewPane } from './PreviewPane'
import { TabStrip } from './TabStrip'
import { useTabContext } from './useTabContext'

// Monaco doesn't support mobile browsers, so touch devices get CodeMirror (§8). Both are lazy.
const MonacoEditor = lazy(() => import('./MonacoEditor'))
const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor'))

/** Editor group: tab strip plus the active tab's editor. */
export function EditorArea() {
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const active = tabs.find((t) => t.id === activeId)

  return (
    <FileDropZone>
      <section className="bg-editor flex h-full flex-col" aria-label="Editor">
        <TabStrip />
        {active ? <EditorPane key={active.id} tab={active} /> : <EmptyEditor />}
      </section>
    </FileDropZone>
  )
}

function EmptyEditor() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 select-none">
      <img src="/favicon.svg" alt="" className="size-24 opacity-10 grayscale" />
      <p className="text-muted text-xs">No open tabs</p>
      {canCreateTab() && (
        <Button
          variant="secondary"
          onClick={() => {
            startNewFile('tabs')
          }}
        >
          <Codicon name="add" /> New tab
        </Button>
      )}
      {canCreateTab() && (
        <Button variant="secondary" onClick={pickAndOpenFiles} data-testid="empty-open-file">
          <Codicon name="folder-opened" /> Open file
        </Button>
      )}
    </div>
  )
}

function EditorPane({ tab }: { tab: TabMeta }) {
  const ctx = useTabContext(tab)
  const { tabDoc, synced } = useTabDoc(tab.id)
  const theme = usePrefs((s) => s.theme)
  const touch = useTouchDevice()
  const previewOpen = useMarkdownPreview((s) => s.open[tab.id] === true)
  const preview = previewOpen && tab.language === 'markdown' && tabDoc !== undefined
  const Editor = touch ? CodeMirrorEditor : MonacoEditor
  const readOnlyMessage = ctx.canEdit ? 'Loading…' : `Read-only: ${ctx.ownerName} locked this tab.`

  const editor = (
    <div className="relative h-full min-h-0 flex-1" data-testid="editor-pane">
      {tabDoc && (
        <Suspense fallback={<EditorLoading />}>
          <Editor
            key={tabDoc.instance}
            tabDoc={tabDoc}
            language={tab.language}
            readOnly={!ctx.canEdit || !synced}
            readOnlyMessage={readOnlyMessage}
            theme={theme}
          />
        </Suspense>
      )}
      {!synced && <EditorLoading overlay />}
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {ctx.locked && <LockBanner tab={tab} />}
      <div className="flex min-h-0 flex-1 flex-col">
        {touch ? (
          // One at a time on a phone: the preview button switches between them. The editor stays
          // mounted (hidden), so its undo history and position survive.
          <>
            <div className={preview ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>{editor}</div>
            {preview && (
              <div className="min-h-0 flex-1">
                <PreviewPane key={tabDoc.instance} tabDoc={tabDoc} />
              </div>
            )}
          </>
        ) : (
          <EditorWithPreview editor={editor} preview={preview ? tabDoc : null} />
        )}
      </div>
    </div>
  )
}

/**
 * The editor, with the preview beside it when open (desktop), as VS Code's "Open Preview to the
 * Side". The editor's panel is always there, so opening or closing the preview never remounts it.
 */
function EditorWithPreview({ editor, preview }: { editor: ReactNode; preview: TabDoc | null }) {
  const layout = useDefaultLayout({ id: 'md-split', storage: layoutStorage })
  return (
    <Group
      id="md-split"
      orientation="horizontal"
      className="min-h-0 flex-1"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
    >
      <Panel id="md-split-editor" minSize={160} defaultSize="50%">
        {editor}
      </Panel>
      {preview && (
        <>
          <Separator className="bg-border hover:bg-focus data-[separator=active]:bg-focus w-px transition-colors" />
          <Panel id="md-split-preview" minSize={160} defaultSize="50%">
            <PreviewPane key={preview.instance} tabDoc={preview} />
          </Panel>
        </>
      )}
    </Group>
  )
}
function EditorLoading({ overlay = false }: { overlay?: boolean }) {
  return (
    <div
      className={
        overlay
          ? 'bg-editor/60 text-muted pointer-events-none absolute inset-x-0 top-0 z-10 px-4 py-2 text-xs'
          : 'text-muted px-4 py-2 text-xs'
      }
      data-testid="editor-loading"
    >
      Loading…
    </div>
  )
}

function LockBanner({ tab }: { tab: TabMeta }) {
  const ctx = useTabContext(tab)
  return (
    <div
      role="status"
      data-testid="lock-banner"
      className="bg-widget border-border text-fg flex min-h-8 shrink-0 items-center gap-2 border-b px-3 py-1 text-xs"
    >
      <Codicon name="lock" />
      <span className="flex-1">
        {ctx.isOwner
          ? "You locked this tab. Others can read it but can't edit."
          : `Locked by ${ctx.ownerName}. You can read and copy, but not edit.`}
      </span>
      {ctx.canUnlock && (
        <Button
          variant="link"
          className="h-auto text-xs"
          onClick={() => {
            setTabLocked(tab, false)
          }}
        >
          {ctx.isOwner ? 'Unlock' : 'Force unlock'}
        </Button>
      )}
    </div>
  )
}
