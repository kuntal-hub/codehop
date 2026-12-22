import { lazy, Suspense, useEffect, useState } from 'react'
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels'
import { getActiveEditor } from '@/lib/editor/activeEditor'
import { layoutStorage } from '@/lib/storage'
import { requestTerminalFocus } from '@/store/terminal'
import { ActivityBar, type SideView } from './ActivityBar'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { EditorArea } from '@/components/editor/EditorArea'
import { RoomStatusBar } from './RoomStatusBar'
import { SideBar } from './SideBar'
import { MobileShell } from './MobileShell'
import { RoomOverlays } from './RoomOverlays'
import { ChatModeShell } from '@/components/chatmode/ChatModeShell'
import { MOBILE_QUERY, useMediaQuery } from '@/lib/useMediaQuery'
import { usePrefs } from '@/store/prefs'
import { focusChatInput, registerShell, setChatShown, setTerminalShown, shell } from '@/store/ui'
import { isSolo, useWorkspace } from '@/store/workspace'

// The terminal's code is loaded the first time it opens.
const TerminalPanel = lazy(() => import('@/components/terminal/TerminalPanel'))

function ResizeHandle() {
  return (
    <Separator className="bg-border hover:bg-focus data-[separator=active]:bg-focus w-px transition-colors" />
  )
}

function HorizontalResizeHandle() {
  return (
    <Separator className="bg-border hover:bg-focus data-[separator=active]:bg-focus h-px transition-colors" />
  )
}

/** Terminal height when it opens for the first time, and when un-maximized. */
const TERMINAL_DEFAULT = '35%'
const TERMINAL_MAX = '85%'

export function RoomShell() {
  const mobile = useMediaQuery(MOBILE_QUERY)
  const chatMode = usePrefs((s) => s.chatMode)
  // Solo has no chat.
  const solo = useWorkspace((s) => s.mode === 'solo')
  return (
    <>
      {!mobile ? <DesktopShell /> : chatMode && !solo ? <ChatModeShell /> : <MobileShell />}
      <RoomOverlays />
    </>
  )
}

/** The VS Code-like workspace: activity bar, side bar, editor group + terminal, chat, status bar. */
function DesktopShell() {
  const [view, setView] = useState<SideView>('explorer')
  const [sideCollapsed, setSideCollapsed] = useState(false)
  const [chatCollapsed, setChatCollapsed] = useState(false)
  const [terminalSize, setTerminalSize] = useState(0)
  const [terminalLoaded, setTerminalLoaded] = useState(false)
  const sideRef = usePanelRef()
  const chatRef = usePanelRef()
  const terminalRef = usePanelRef()
  // Solo has no chat panel, so its layout is remembered apart from a room's.
  const solo = useWorkspace((s) => s.mode === 'solo')
  const layout = useDefaultLayout({ id: solo ? 'solo' : 'room', storage: layoutStorage })
  const editorLayout = useDefaultLayout({
    id: solo ? 'solo-editor' : 'room-editor',
    storage: layoutStorage,
  })
  const terminalOpen = terminalSize > 0
  if (terminalOpen && !terminalLoaded) setTerminalLoaded(true)

  function selectView(next: SideView) {
    const panel = sideRef.current
    if (next === view && !sideCollapsed) panel?.collapse()
    else {
      setView(next)
      panel?.expand()
    }
  }

  function toggleChat() {
    const panel = chatRef.current
    if (panel?.isCollapsed()) panel.expand()
    else panel?.collapse()
  }

  useEffect(() => {
    setTerminalShown(terminalOpen)
  }, [terminalOpen])
  useEffect(() => {
    setChatShown(!chatCollapsed)
  }, [chatCollapsed])
  useEffect(
    () => () => {
      setTerminalShown(false)
      setChatShown(false)
    },
    [],
  )

  useEffect(() => {
    const setTerminal = (open?: boolean) => {
      const panel = terminalRef.current
      if (!panel) return
      const isOpen = !panel.isCollapsed()
      const next = open ?? !isOpen
      if (next) {
        if (!isOpen) {
          panel.expand()
          // First time (nothing remembered): open at a comfortable height, not the minimum.
          if (panel.getSize().asPercentage < 15) panel.resize(TERMINAL_DEFAULT)
        }
        requestTerminalFocus()
      } else if (isOpen) {
        const hadFocus = document.activeElement?.closest('[data-terminal]') != null
        panel.collapse()
        if (hadFocus) getActiveEditor()?.focus()
      }
    }
    return registerShell({
      toggleChat: () => {
        const panel = chatRef.current
        if (panel?.isCollapsed()) panel.expand()
        else panel?.collapse()
      },
      toggleSideBar: () => {
        const panel = sideRef.current
        if (panel?.isCollapsed()) panel.expand()
        else panel?.collapse()
      },
      showView: (next) => {
        if (isSolo() && next === 'people') return
        setView(next)
        sideRef.current?.expand()
      },
      focusChat: () => {
        if (isSolo()) return
        chatRef.current?.expand()
        focusChatInput()
      },
      toggleTerminal: setTerminal,
    })
  }, [chatRef, sideRef, terminalRef])

  const maximized = terminalSize > 80

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <ActivityBar
          view={sideCollapsed ? null : view}
          chatOpen={!chatCollapsed}
          onSelectView={selectView}
          onToggleChat={toggleChat}
          terminalOpen={terminalOpen}
          onToggleTerminal={() => {
            shell.toggleTerminal(!terminalOpen)
          }}
        />
        <Group
          id={solo ? 'solo' : 'room'}
          orientation="horizontal"
          className="min-w-0 flex-1"
          defaultLayout={layout.defaultLayout}
          onLayoutChanged={layout.onLayoutChanged}
        >
          <Panel
            id="side"
            panelRef={sideRef}
            collapsible
            minSize={170}
            defaultSize="20%"
            onResize={(size) => {
              setSideCollapsed(size.inPixels < 1)
            }}
          >
            <SideBar view={view} />
          </Panel>
          <ResizeHandle />
          <Panel id="editor" minSize="30%">
            <Group
              id={solo ? 'solo-editor' : 'room-editor'}
              orientation="vertical"
              className="h-full"
              defaultLayout={editorLayout.defaultLayout}
              onLayoutChanged={editorLayout.onLayoutChanged}
            >
              <Panel id="editor-main" minSize={80}>
                <EditorArea />
              </Panel>
              <HorizontalResizeHandle />
              <Panel
                id="terminal"
                panelRef={terminalRef}
                collapsible
                minSize={120}
                defaultSize="0%"
                onResize={(size) => {
                  setTerminalSize(size.inPixels < 1 ? 0 : size.asPercentage)
                }}
              >
                {terminalLoaded && (
                  <Suspense fallback={<div className="bg-editor h-full" />}>
                    <TerminalPanel
                      shown={terminalOpen}
                      onClose={() => {
                        const hadFocus = document.activeElement?.closest('[data-terminal]') != null
                        terminalRef.current?.collapse()
                        if (hadFocus) getActiveEditor()?.focus()
                      }}
                      maximized={maximized}
                      onToggleMaximize={() => {
                        terminalRef.current?.resize(maximized ? TERMINAL_DEFAULT : TERMINAL_MAX)
                      }}
                    />
                  </Suspense>
                )}
              </Panel>
            </Group>
          </Panel>
          {!solo && (
            <>
              <ResizeHandle />
              <Panel
                id="chat"
                panelRef={chatRef}
                collapsible
                minSize={220}
                defaultSize="25%"
                onResize={(size) => {
                  setChatCollapsed(size.inPixels < 1)
                }}
              >
                <ChatPanel />
              </Panel>
            </>
          )}
        </Group>
      </div>
      <RoomStatusBar />
    </div>
  )
}
