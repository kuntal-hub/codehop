import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { Codicon } from '@/components/Codicon'
import { EditorArea } from '@/components/editor/EditorArea'
import {
  EXPORT_FORMATS,
  EXPORT_POLICY_NOTE,
  SOLO_EXPORT_FORMATS,
  exportRoom,
  exportSolo,
} from '@/lib/export/exportRoom'
import { useCanExport } from '@/lib/export/useCanExport'
import { installApp, useInstall } from '@/lib/install'
import { cn } from '@/lib/utils'
import { useChat } from '@/store/chat'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { requestTerminalFocus } from '@/store/terminal'
import {
  focusChatInput,
  registerShell,
  setLeaveConfirmOpen,
  setChatShown,
  setShareOpen,
  setTerminalShown,
  shell,
  type MobileView,
} from '@/store/ui'
import { isSolo, useWorkspace } from '@/store/workspace'
import { ExplorerView } from './ExplorerView'
import { PeopleView } from './PeopleView'
import { RoomStatusBar } from './RoomStatusBar'
import { SettingsView } from './SettingsView'

const TerminalPanel = lazy(() => import('@/components/terminal/TerminalPanel'))

/**
 * Keeps `--app-height` equal to the visible viewport, so the chat input stays above the on-screen
 * keyboard on iOS Safari (Android Chrome resizes the layout itself, see index.html).
 */
function useVisualViewportHeight(): void {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const update = () => {
      root.style.setProperty('--app-height', `${String(vv.height)}px`)
      // iOS scrolls the page up when the keyboard opens; keep the layout pinned.
      if (vv.offsetTop > 0) window.scrollTo(0, 0)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--app-height')
    }
  }, [])
}

/** Messages from others that arrived while the chat wasn't on screen. */
function useUnreadChat(chatVisible: boolean): number {
  const messages = useChat((s) => s.messages)
  const you = useRoom((s) => s.info?.you)
  const lastId = messages.at(-1)?.id ?? null
  const [seenId, setSeenId] = useState<string | null>(lastId)
  if (chatVisible && seenId !== lastId) setSeenId(lastId)
  if (chatVisible) return 0
  let unread = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m || m.id === seenId) break
    if (m.authorId !== you && m.system !== true && m.deleted !== true) unread++
  }
  return unread
}

function BarButton({
  icon,
  label,
  active,
  badge = 0,
  onClick,
  view,
}: {
  icon: string
  label: string
  active: boolean
  badge?: number
  onClick: () => void
  view: MobileView
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      data-testid={`mobile-nav-${view}`}
      className={cn(
        'relative flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 text-[11px]',
        active ? 'text-activity-fg' : 'text-activity-inactive',
      )}
    >
      {active && <span className="bg-activity-fg absolute inset-x-4 top-0 h-0.5" aria-hidden />}
      <span className="relative">
        <Codicon name={icon} className="text-[22px]!" />
        {badge > 0 && (
          <span
            className="bg-focus absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold text-white"
            data-testid={`mobile-nav-${view}-badge`}
          >
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      {label}
    </button>
  )
}

function MoreRow({
  icon,
  children,
  onClick,
  testId,
}: {
  icon: string
  children: ReactNode
  onClick: () => void
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="hover:bg-list-hover flex min-h-11 w-full items-center gap-3 px-5 text-left text-sm"
    >
      <Codicon name={icon} className="text-muted text-base!" />
      {children}
    </button>
  )
}

function MoreView() {
  const exportAllowed = useCanExport()
  const theme = usePrefs((s) => s.theme)
  const toggleTheme = usePrefs((s) => s.toggleTheme)
  const installed = useInstall((s) => s.installed)
  const solo = useWorkspace((s) => s.mode === 'solo')
  const navigate = useNavigate()
  return (
    <div className="bg-sidebar h-full overflow-y-auto pb-4" data-testid="mobile-more">
      <ExplorerView />
      <div className="border-border mt-2 border-t pt-2">
        <MoreRow
          icon="live-share"
          testId="more-share"
          onClick={() => {
            setShareOpen(true)
          }}
        >
          {solo ? 'Share as room' : 'Share (QR code and link)'}
        </MoreRow>
        {exportAllowed && (
          <>
            {solo
              ? SOLO_EXPORT_FORMATS.map(({ format, label, icon }) => (
                  <MoreRow
                    key={format}
                    icon={icon}
                    onClick={() => {
                      exportSolo(format)
                    }}
                  >
                    Export: {label}
                  </MoreRow>
                ))
              : EXPORT_FORMATS.map(({ format, label, icon }) => (
                  <MoreRow
                    key={format}
                    icon={icon}
                    onClick={() => {
                      exportRoom(format)
                    }}
                  >
                    Export: {label}
                  </MoreRow>
                ))}
            {!solo && <p className="text-muted px-5 pb-2 text-xs">{EXPORT_POLICY_NOTE}</p>}
          </>
        )}
        <MoreRow
          icon="terminal"
          testId="more-terminal"
          onClick={() => {
            shell.toggleTerminal(true)
          }}
        >
          Terminal
        </MoreRow>
        {!installed && (
          <MoreRow icon="desktop-download" testId="more-install" onClick={() => void installApp()}>
            Install app
          </MoreRow>
        )}
        <MoreRow icon="color-mode" onClick={toggleTheme}>
          Switch to {theme === 'dark' ? 'light' : 'dark'} theme
        </MoreRow>
        {solo ? (
          <MoreRow
            icon="close"
            testId="more-close-solo"
            onClick={() => {
              void navigate('/')
            }}
          >
            Close
          </MoreRow>
        ) : (
          <MoreRow
            icon="sign-out"
            onClick={() => {
              setLeaveConfirmOpen(true)
            }}
          >
            Leave room
          </MoreRow>
        )}
      </div>
      <div className="border-border mt-2 border-t pt-3">
        <SettingsView />
      </div>
    </div>
  )
}

/** Phones and small tablets (< 900 px): one view at a time with a bottom bar (§12). */
export function MobileShell() {
  const [view, setView] = useState<MobileView>('code')
  // The terminal's code loads the first time it opens, then it stays mounted (keeps its input).
  const [terminalLoaded, setTerminalLoaded] = useState(false)
  if (view === 'terminal' && !terminalLoaded) setTerminalLoaded(true)
  const unread = useUnreadChat(view === 'chat')
  const waiting = useRoom((s) => (s.info?.viewerRole === 'host' ? s.joinRequests.length : 0))
  // Solo has no chat or People view.
  const solo = useWorkspace((s) => s.mode === 'solo')
  useVisualViewportHeight()

  useEffect(
    () =>
      registerShell({
        toggleChat: () => {
          if (isSolo()) return
          setView((v) => (v === 'chat' ? 'code' : 'chat'))
        },
        toggleSideBar: () => {
          setView((v) => (v === 'more' ? 'code' : 'more'))
        },
        showView: (side) => {
          if (isSolo() && side === 'people') return
          setView(side === 'people' ? 'people' : 'more')
        },
        focusChat: () => {
          if (isSolo()) return
          setView('chat')
          focusChatInput()
        },
        toggleTerminal: (open) => {
          setView((v) => {
            const next = open ?? v !== 'terminal'
            if (next) return 'terminal'
            return v === 'terminal' ? 'code' : v
          })
          requestTerminalFocus()
        },
      }),
    [],
  )

  useEffect(() => {
    setTerminalShown(view === 'terminal')
    setChatShown(view === 'chat')
  }, [view])
  useEffect(
    () => () => {
      setTerminalShown(false)
      setChatShown(false)
    },
    [],
  )

  // Every view stays mounted (hidden when not shown) so the editor and chat keep their state.
  const pane = (name: MobileView, children: ReactNode) => (
    <div className={cn('h-full min-h-0', view === name ? 'flex flex-col' : 'hidden')}>
      {children}
    </div>
  )

  return (
    <div
      className="flex h-[var(--app-height,100dvh)] flex-col overflow-hidden"
      data-testid="mobile-shell"
    >
      <div className="min-h-0 flex-1">
        {pane('code', <EditorArea />)}
        {!solo && pane('chat', <ChatPanel />)}
        {!solo &&
          pane(
            'people',
            <div className="bg-sidebar h-full overflow-y-auto">
              {/* The desktop side bar's title, so the count below doesn't sit on the screen edge. */}
              <h2 className="section-title flex h-[35px] shrink-0 items-center px-5">People</h2>
              <PeopleView />
            </div>,
          )}
        {pane('more', <MoreView />)}
        {terminalLoaded &&
          pane(
            'terminal',
            <Suspense fallback={<div className="bg-editor h-full" />}>
              <TerminalPanel
                shown={view === 'terminal'}
                onClose={() => {
                  setView('code')
                }}
              />
            </Suspense>,
          )}
      </div>
      <RoomStatusBar />
      <nav
        className="bg-activity flex shrink-0 pb-[env(safe-area-inset-bottom)]"
        aria-label="Views"
      >
        <BarButton
          icon="code"
          label="Code"
          view="code"
          active={view === 'code'}
          onClick={() => {
            setView('code')
          }}
        />
        {!solo && (
          <>
            <BarButton
              icon="comment-discussion"
              label="Chat"
              view="chat"
              active={view === 'chat'}
              badge={unread}
              onClick={() => {
                setView('chat')
              }}
            />
            <BarButton
              icon="organization"
              label="People"
              view="people"
              active={view === 'people'}
              badge={waiting}
              onClick={() => {
                setView('people')
              }}
            />
          </>
        )}
        <BarButton
          icon="ellipsis"
          label="More"
          view="more"
          active={view === 'more'}
          onClick={() => {
            setView('more')
          }}
        />
      </nav>
    </div>
  )
}
