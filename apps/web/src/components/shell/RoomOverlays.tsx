import { lazy, Suspense, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { MediaViewer } from '@/components/chat/MediaViewer'
import { ShareDialog } from '@/components/share/ShareDialog'
import { SoloShareDialog } from '@/components/share/SoloShareDialog'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { copyLastMessage } from '@/lib/chat/chatActions'
import { leaveRoom } from '@/lib/session'
import { isMacPlatform, matchShortcut } from '@/lib/shortcuts'
import { pickAndOpenFiles, setActiveTab } from '@/lib/tabs/tabActions'
import { newTerminal } from '@/lib/terminal/sessions'
import { isTouchDevice } from '@/lib/useMediaQuery'
import { toggleWordWrap } from '@/store/editorPrefs'
import { togglePreview } from '@/store/markdownPreview'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { setLeaveConfirmOpen, setPaletteOpen, setShareOpen, shell, useUi } from '@/store/ui'
import { isSolo, useWorkspace } from '@/store/workspace'

const CommandPalette = lazy(() => import('@/components/palette/CommandPalette'))

/** Typing in a text field other than the code editor (chat, terminal, a name box…). */
function typingOutsideEditor(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[data-testid="editor-pane"]')) return false
  return target.isContentEditable || target.matches('input, textarea, select')
}

/** Global shortcuts (§12). Listens in the capture phase, so it runs before Monaco/CodeMirror. */
function useGlobalShortcuts(): void {
  useEffect(() => {
    const mac = isMacPlatform()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const shortcut = matchShortcut(e, mac)
      if (!shortcut) return
      // Alt+Z types a character on some keyboards (Ω on a Mac): leave it to other text fields.
      if (shortcut.id === 'toggleWordWrap' && typingOutsideEditor(e.target)) return
      // Ctrl+Shift+V is the browser's paste-as-plain-text everywhere but on a Markdown tab.
      const active = useTabs.getState().tabs.find((t) => t.id === useTabs.getState().activeId)
      if (shortcut.id === 'togglePreview') {
        // In chat, the terminal or a name box it's a paste.
        if (active?.language !== 'markdown' || typingOutsideEditor(e.target)) return
      }
      e.preventDefault()
      e.stopPropagation()
      switch (shortcut.id) {
        case 'palette':
          setPaletteOpen(!useUi.getState().paletteOpen)
          return
        // There is no chat in solo: its shortcuts do nothing.
        case 'copyLastMessage':
          if (!isSolo()) copyLastMessage()
          return
        case 'focusChat':
          if (isSolo()) return
          setPaletteOpen(false)
          shell.focusChat()
          return
        case 'switchTab': {
          const tab = useTabs.getState().tabs[shortcut.index]
          if (tab) setActiveTab(tab.id)
          return
        }
        case 'toggleTerminal': {
          // As in VS Code: open and focus it; if it already has focus, hide it.
          setPaletteOpen(false)
          const focused = document.activeElement?.closest('[data-terminal]') != null
          shell.toggleTerminal(!(useUi.getState().terminalOpen && focused))
          return
        }
        case 'newTerminal':
          setPaletteOpen(false)
          newTerminal()
          shell.toggleTerminal(true)
          return
        case 'toggleWordWrap':
          toggleWordWrap(isTouchDevice())
          return
        case 'openFile':
          setPaletteOpen(false)
          pickAndOpenFiles()
          return
        case 'togglePreview':
          if (active) togglePreview(active.id)
          return
      }
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [])
}

/** Asks before leaving the room; every "Leave room" button opens this instead of leaving. */
function LeaveRoomDialog() {
  const navigate = useNavigate()
  const open = useUi((s) => s.leaveConfirmOpen)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setLeaveConfirmOpen}
      title="Leave this room?"
      description={
        isHost
          ? 'You’re the host. If anyone else is in the room, one of them becomes the host.'
          : 'You’ll stop seeing its chat and tabs until you join again.'
      }
      confirmLabel="Leave"
      onConfirm={() => {
        setLeaveConfirmOpen(false)
        leaveRoom()
        void navigate('/')
      }}
    />
  )
}

/** Dialogs and shortcuts shared by the desktop and mobile room layouts. */
export function RoomOverlays() {
  const code = useRoom((s) => s.info?.code)
  const solo = useWorkspace((s) => s.mode === 'solo')
  const shareOpen = useUi((s) => s.shareOpen)
  const paletteOpen = useUi((s) => s.paletteOpen)
  // The palette's code loads the first time it opens, then stays mounted.
  const [paletteLoaded, setPaletteLoaded] = useState(false)
  if (paletteOpen && !paletteLoaded) setPaletteLoaded(true)
  useGlobalShortcuts()

  useEffect(
    () => () => {
      setShareOpen(false)
      setPaletteOpen(false)
      setLeaveConfirmOpen(false)
      useUi.setState({ viewing: null })
    },
    [],
  )

  return (
    <>
      {solo ? (
        <SoloShareDialog open={shareOpen} onOpenChange={setShareOpen} />
      ) : (
        code !== undefined && (
          <ShareDialog code={code} open={shareOpen} onOpenChange={setShareOpen} />
        )
      )}
      <LeaveRoomDialog />
      <MediaViewer />
      {paletteLoaded && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
    </>
  )
}
