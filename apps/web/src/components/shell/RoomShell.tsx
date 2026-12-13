import { useEffect, useState } from 'react'
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels'
import { layoutStorage } from '@/lib/storage'
import { ActivityBar, type SideView } from './ActivityBar'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { EditorArea } from '@/components/editor/EditorArea'
import { RoomStatusBar } from './RoomStatusBar'
import { SideBar } from './SideBar'
import { MobileShell } from './MobileShell'
import { RoomOverlays } from './RoomOverlays'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { focusChatInput, registerShell } from '@/store/ui'

function ResizeHandle() {
  return (
    <Separator className="bg-border hover:bg-focus data-[separator=active]:bg-focus w-px transition-colors" />
  )
}

/** Below this width the room shows one view at a time (§12). */
export const MOBILE_QUERY = '(max-width: 899px)'

export function RoomShell() {
  const mobile = useMediaQuery(MOBILE_QUERY)
  return (
    <>
      {mobile ? <MobileShell /> : <DesktopShell />}
      <RoomOverlays />
    </>
  )
}

/** The VS Code-like workspace: activity bar, side bar, editor group, chat panel, status bar. */
function DesktopShell() {
  const [view, setView] = useState<SideView>('explorer')
  const [sideCollapsed, setSideCollapsed] = useState(false)
  const [chatCollapsed, setChatCollapsed] = useState(false)
  const sideRef = usePanelRef()
  const chatRef = usePanelRef()
  const layout = useDefaultLayout({ id: 'room', storage: layoutStorage })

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

  useEffect(
    () =>
      registerShell({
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
          setView(next)
          sideRef.current?.expand()
        },
        focusChat: () => {
          chatRef.current?.expand()
          focusChatInput()
        },
      }),
    [chatRef, sideRef],
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <ActivityBar
          view={sideCollapsed ? null : view}
          chatOpen={!chatCollapsed}
          onSelectView={selectView}
          onToggleChat={toggleChat}
        />
        <Group
          id="room"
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
            <EditorArea />
          </Panel>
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
        </Group>
      </div>
      <RoomStatusBar />
    </div>
  )
}
