import { TAB_LANGUAGES, TAB_LANGUAGE_IDS, type TabMeta } from '@codehop/shared'
import { Command } from 'cmdk'
import { useState, type ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { TabIcon } from '@/components/editor/TabIcon'
import { deleteRoom } from '@/lib/admin'
import { copyLastMessage, FILES_INSECURE_MESSAGE, pickAndShareFiles } from '@/lib/chat/chatActions'
import { canShareFiles } from '@/lib/files/secure'
import { copyWithToast } from '@/lib/clipboard'
import { roomLink } from '@/lib/config'
import {
  EXPORT_FORMATS,
  SOLO_EXPORT_FORMATS,
  exportRoom,
  exportSolo,
} from '@/lib/export/exportRoom'
import { useCanExport } from '@/lib/export/useCanExport'
import { installApp, useInstall } from '@/lib/install'
import { isMacPlatform, shortcutLabel, type Shortcut } from '@/lib/shortcuts'
import { SOLO_OWNER_ID } from '@/lib/solo/soloMeta'
import { discardSolo } from '@/lib/solo/soloSession'
import { tabPermissions } from '@/lib/tabs/permissions'
import {
  canCreateTab,
  closeTab,
  copyTab,
  pickAndOpenFiles,
  startNewFile,
  downloadTab,
  renameTab,
  setActiveTab,
  setAllMyTabsLocked,
  setTabLanguage,
  setTabLocked,
} from '@/lib/tabs/tabActions'
import { formatRoomCode } from '@codehop/shared'
import { useTouchDevice } from '@/lib/useMediaQuery'
import {
  changeFontSize,
  resolveEditorSettings,
  setEditorSetting,
  toggleWordWrap,
  useEditorPrefs,
} from '@/store/editorPrefs'
import { togglePreview } from '@/store/markdownPreview'
import { clearNotifications, setDnd, useNotifications } from '@/store/notifications'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { useTerminal } from '@/store/terminal'
import {
  setLeaveConfirmOpen,
  setNotificationsOpen,
  setPaletteOpen,
  setShareOpen,
  shell,
  useUi,
} from '@/store/ui'
import { useWorkspace } from '@/store/workspace'
import { ensureTerminal, killAllTerminals, newTerminal } from '@/lib/terminal/sessions'

type Page = 'root' | 'language' | 'rename' | 'close' | 'delete-room' | 'discard-solo'

const mac = isMacPlatform()
const SHORTCUT_IDS: readonly string[] = [
  'palette',
  'copyLastMessage',
  'focusChat',
  'switchTab',
  'toggleTerminal',
  'newTerminal',
  'toggleWordWrap',
  'openFile',
]
const isShortcutId = (s: string): s is Shortcut['id'] => SHORTCUT_IDS.includes(s)

function Item({
  icon,
  children,
  shortcut,
  onSelect,
  value,
  keywords,
  disabledReason,
}: {
  /** A codicon name, or an element such as a file icon. */
  icon?: string | ReactNode
  children: ReactNode
  /** A shortcut id, or a literal label such as `Alt+1`. */
  shortcut?: string
  onSelect: () => void
  value: string
  keywords?: string[]
  /** When set, the item can't be run, and this says why. */
  disabledReason?: string
}) {
  const label =
    shortcut === undefined ? null : isShortcutId(shortcut) ? shortcutLabel(shortcut, mac) : shortcut
  return (
    <Command.Item
      value={value}
      {...(keywords ? { keywords } : {})}
      onSelect={onSelect}
      disabled={disabledReason !== undefined}
      className="data-[selected=true]:bg-focus flex h-[26px] cursor-default items-center gap-2 rounded-[3px] px-2 text-[13px] data-[disabled=true]:opacity-50 data-[selected=true]:text-white [@media(pointer:coarse)]:h-11"
    >
      <span className="flex w-4 justify-center">
        {typeof icon === 'string' ? <Codicon name={icon} /> : icon}
      </span>
      <span className="flex-1 truncate">{children}</span>
      {disabledReason !== undefined && (
        <span className="text-muted truncate text-xs" data-testid="palette-disabled-reason">
          {disabledReason}
        </span>
      )}
      {label !== null && <kbd className="text-muted font-sans text-xs">{label}</kbd>}
    </Command.Item>
  )
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:text-muted px-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase"
    >
      {children}
    </Command.Group>
  )
}

/** VS Code-style command palette (Ctrl/Cmd+Shift+P or F1). Loaded on first use. */
export default function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  const [page, setPage] = useState<Page>('root')
  const [search, setSearch] = useState('')

  function onOpenChange(next: boolean) {
    setPaletteOpen(next)
    if (!next) {
      setPage('root')
      setSearch('')
    }
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      loop
      shouldFilter={page !== 'rename'}
      overlayClassName="fixed inset-0 z-50 bg-black/20"
      contentClassName="bg-widget text-fg border-widget-border fixed top-[12vh] left-1/2 z-50 w-[min(600px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-[6px] border shadow-2xl"
      onKeyDown={(e) => {
        // Backspace on an empty input goes back to the command list.
        if (e.key === 'Backspace' && search === '' && page !== 'root') {
          e.preventDefault()
          setPage('root')
        }
      }}
    >
      <div className="p-1.5">
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder={PLACEHOLDER[page]}
          data-testid="palette-input"
          className="bg-input text-input-fg border-focus h-[26px] w-full rounded-[2px] border px-2 text-[13px] outline-none [@media(pointer:coarse)]:h-11"
        />
      </div>
      <Command.List
        className="max-h-[min(60vh,420px)] overflow-y-auto pb-1.5"
        data-testid="palette-list"
      >
        <Command.Empty className="text-muted px-4 py-2 text-[13px]">
          No matching commands.
        </Command.Empty>
        <PageContent
          page={page}
          search={search}
          go={(p) => {
            setPage(p)
            setSearch('')
          }}
          close={() => {
            onOpenChange(false)
          }}
        />
      </Command.List>
    </Command.Dialog>
  )
}

const PLACEHOLDER: Record<Page, string> = {
  root: 'Type a command or a tab name',
  language: 'Pick a language for this tab',
  rename: 'New name, then Enter',
  close: 'Close this tab?',
  'delete-room': 'End the room for everyone?',
  'discard-solo': 'Discard the solo workspace?',
}

function PageContent({
  page,
  search,
  go,
  close,
}: {
  page: Page
  search: string
  go: (page: Page) => void
  close: () => void
}) {
  const info = useRoom((s) => s.info)
  const tabs = useTabs((s) => s.tabs)
  const active = useTabs((s) => s.tabs.find((t) => t.id === s.activeId))
  const theme = usePrefs((s) => s.theme)
  const toggleTheme = usePrefs((s) => s.toggleTheme)
  const autoCopy = usePrefs((s) => s.autoCopy)
  const setAutoCopy = usePrefs((s) => s.setAutoCopy)
  const exportAllowed = useCanExport()
  const terminalOpen = useUi((s) => s.terminalOpen)
  const terminalCount = useTerminal((s) => Object.keys(s.sessions).length)
  const touch = useTouchDevice()
  const installed = useInstall((s) => s.installed)
  const solo = useWorkspace((s) => s.mode === 'solo')
  const editor = resolveEditorSettings(
    useEditorPrefs((s) => s.settings),
    touch,
  )
  // Solo has no room, so nothing about chat, people, locks or the room is offered.
  if (!info && !solo) return null
  const isHost = info?.viewerRole === 'host'
  const you = solo ? SOLO_OWNER_ID : info?.you
  const perms = active
    ? tabPermissions(active, you, solo ? SOLO_OWNER_ID : info?.hostMemberId)
    : null
  const myTabs = tabs.filter((t) => t.ownerId === you)

  /** Runs `fn` after closing the palette (so focus lands where the command puts it). */
  const run = (fn: () => void) => () => {
    close()
    setTimeout(fn, 0)
  }

  if (page === 'language' && active) {
    return (
      <Group heading={`Language of ${active.title}`}>
        {TAB_LANGUAGE_IDS.map((id) => (
          <Item
            key={id}
            value={TAB_LANGUAGES[id].label}
            icon={id === active.language ? 'check' : undefined}
            onSelect={run(() => {
              setTabLanguage(active, id)
            })}
          >
            {TAB_LANGUAGES[id].label}
          </Item>
        ))}
      </Group>
    )
  }
  if (page === 'rename' && active) {
    const title = search.trim()
    return (
      <Group heading={`Rename ${active.title}`}>
        <Item
          value="rename"
          icon="edit"
          onSelect={run(() => {
            if (title !== '') renameTab(active, title)
          })}
        >
          {title === '' ? 'Type the new name' : `Rename to “${title}”`}
        </Item>
      </Group>
    )
  }
  if (page === 'close' && active) {
    return (
      <Group heading={solo ? `Close ${active.title}?` : `Close ${active.title} for everyone?`}>
        <Item
          value="close tab"
          icon="close"
          onSelect={run(() => {
            closeTab(active)
          })}
        >
          Close {active.title}
        </Item>
        <Item
          value="cancel"
          icon="arrow-left"
          onSelect={() => {
            go('root')
          }}
        >
          Cancel
        </Item>
      </Group>
    )
  }
  if (page === 'discard-solo' && solo) {
    return (
      <Group heading="Discard the solo workspace? All solo tabs and their content are deleted from this device.">
        <Item value="discard solo workspace" icon="trash" onSelect={run(() => void discardSolo())}>
          Discard solo workspace
        </Item>
        <Item
          value="cancel"
          icon="arrow-left"
          onSelect={() => {
            go('root')
          }}
        >
          Cancel
        </Item>
      </Group>
    )
  }
  if (page === 'delete-room' && isHost) {
    return (
      <Group heading="Delete the room? Everyone is disconnected and nothing is kept.">
        <Item value="delete room" icon="trash" onSelect={run(deleteRoom)}>
          Delete room for everyone
        </Item>
        <Item
          value="cancel"
          icon="arrow-left"
          onSelect={() => {
            go('root')
          }}
        >
          Cancel
        </Item>
      </Group>
    )
  }

  return (
    <>
      <Group heading="Tabs">
        {canCreateTab() && (
          <Item
            value="New tab"
            keywords={['new file', 'create file']}
            icon="add"
            onSelect={run(() => {
              startNewFile('tabs')
            })}
          >
            New tab
          </Item>
        )}
        {canCreateTab() && (
          <Item
            value="Open file…"
            keywords={['upload', 'import file', 'open file']}
            icon="folder-opened"
            shortcut="openFile"
            onSelect={run(pickAndOpenFiles)}
          >
            Open file…
          </Item>
        )}
        {tabs.map((tab: TabMeta, i) => (
          <Item
            key={tab.id}
            value={`Go to tab ${tab.title}`}
            keywords={[tab.title]}
            icon={<TabIcon name={tab.title} language={tab.language} />}
            shortcut={i < 9 ? `${mac ? '⌥' : 'Alt+'}${String(i + 1)}` : undefined}
            onSelect={run(() => {
              setActiveTab(tab.id)
            })}
          >
            Go to {tab.title}
          </Item>
        ))}
        {active && perms && (
          <>
            {perms.canRename && (
              <Item
                value="Rename tab"
                icon="edit"
                onSelect={() => {
                  go('rename')
                }}
              >
                Rename {active.title}…
              </Item>
            )}
            {perms.canEdit && (
              <Item
                value="Change language"
                icon="symbol-misc"
                onSelect={() => {
                  go('language')
                }}
              >
                Change language…
              </Item>
            )}
            {!solo && perms.canLock && (
              <Item
                value="Lock tab"
                icon="lock"
                onSelect={run(() => {
                  setTabLocked(active, true)
                })}
              >
                Lock {active.title}
              </Item>
            )}
            {!solo && perms.canUnlock && (
              <Item
                value="Unlock tab"
                icon="unlock"
                onSelect={run(() => {
                  setTabLocked(active, false)
                })}
              >
                Unlock {active.title}
              </Item>
            )}
            <Item
              value="Copy tab"
              icon="copy"
              onSelect={run(() => {
                copyTab(active)
              })}
            >
              Copy all of {active.title}
            </Item>
            <Item
              value="Download tab"
              icon="desktop-download"
              onSelect={run(() => {
                downloadTab(active)
              })}
            >
              Download {active.title}
            </Item>
            {perms.canClose && (
              <Item
                value="Close tab"
                icon="close"
                onSelect={() => {
                  go('close')
                }}
              >
                Close {active.title}…
              </Item>
            )}
          </>
        )}
        {!solo && myTabs.length > 0 && (
          <>
            <Item
              value="Lock all my tabs"
              icon="lock"
              onSelect={run(() => {
                setAllMyTabsLocked(true)
              })}
            >
              Lock all my tabs
            </Item>
            <Item
              value="Unlock all my tabs"
              icon="unlock"
              onSelect={run(() => {
                setAllMyTabsLocked(false)
              })}
            >
              Unlock all my tabs
            </Item>
          </>
        )}
      </Group>

      {!solo && (
        <Group heading="Chat">
          <Item
            value="Focus chat"
            icon="comment"
            shortcut="focusChat"
            onSelect={run(() => {
              shell.focusChat()
            })}
          >
            Focus chat
          </Item>
          <Item
            value="Copy last message"
            icon="copy"
            shortcut="copyLastMessage"
            onSelect={run(copyLastMessage)}
          >
            Copy last message
          </Item>
          <Item
            value="Share a file in chat"
            keywords={['attach', 'upload', 'send file']}
            icon="attach"
            onSelect={run(pickAndShareFiles)}
            {...(canShareFiles() ? {} : { disabledReason: FILES_INSECURE_MESSAGE })}
          >
            Share a file in chat…
          </Item>
          <Item
            value="Toggle auto-copy"
            icon="clippy"
            onSelect={run(() => {
              setAutoCopy(!autoCopy)
            })}
          >
            Turn auto-copy {autoCopy ? 'off' : 'on'}
          </Item>
        </Group>
      )}

      <Group heading="Editor">
        {active?.language === 'markdown' && (
          <Item
            value="Markdown: Toggle preview"
            keywords={['render', 'open preview', 'readme']}
            icon="open-preview"
            shortcut="togglePreview"
            onSelect={run(() => {
              togglePreview(active.id)
            })}
          >
            Markdown: Toggle preview
          </Item>
        )}
        <Item
          value="Editor: Toggle word wrap"
          keywords={['wrap', 'long lines']}
          icon="word-wrap"
          shortcut="toggleWordWrap"
          onSelect={run(() => {
            toggleWordWrap(touch)
          })}
        >
          Editor: Turn word wrap {editor.wordWrap ? 'off' : 'on'}
        </Item>
        {!touch && (
          <Item
            value="Editor: Toggle minimap"
            keywords={['overview', 'scroll map']}
            icon="map"
            onSelect={run(() => {
              setEditorSetting('minimap', !editor.minimap)
            })}
          >
            Editor: {editor.minimap ? 'Hide' : 'Show'} minimap
          </Item>
        )}
        <Item
          value="Editor: Toggle suggestions"
          keywords={['autocomplete', 'intellisense', 'completion', 'popup']}
          icon="lightbulb"
          onSelect={run(() => {
            setEditorSetting('suggestions', !editor.suggestions)
          })}
        >
          Editor: Turn suggestions while typing {editor.suggestions ? 'off' : 'on'}
        </Item>
        <Item
          value="Editor: Increase font size"
          keywords={['zoom in', 'bigger', 'text size']}
          icon="zoom-in"
          onSelect={() => {
            changeFontSize(1, touch)
          }}
        >
          Editor: Increase font size ({editor.fontSize})
        </Item>
        <Item
          value="Editor: Decrease font size"
          keywords={['zoom out', 'smaller', 'text size']}
          icon="zoom-out"
          onSelect={() => {
            changeFontSize(-1, touch)
          }}
        >
          Editor: Decrease font size ({editor.fontSize})
        </Item>
        <Item
          value="Editor: Reset font size"
          keywords={['zoom reset', 'text size']}
          icon="discard"
          onSelect={run(() => {
            setEditorSetting('fontSize', null)
          })}
        >
          Editor: Reset font size
        </Item>
        <Item
          value="Editor: Open editor settings"
          keywords={['preferences', 'tab size', 'line numbers', 'whitespace']}
          icon="settings-gear"
          onSelect={run(() => {
            shell.showView('settings')
          })}
        >
          Editor: Open editor settings
        </Item>
      </Group>

      {!solo && info && (
        <Group heading="Room">
          <Item
            value="Share invite QR code"
            icon="live-share"
            onSelect={run(() => {
              setShareOpen(true)
            })}
          >
            Share (QR code and link)
          </Item>
          <Item
            value="Copy room link"
            icon="link"
            onSelect={run(() => void copyWithToast(roomLink(info.code), 'Room link copied'))}
          >
            Copy room link
          </Item>
          <Item
            value="Copy room code"
            icon="key"
            onSelect={run(() => void copyWithToast(formatRoomCode(info.code), 'Room code copied'))}
          >
            Copy room code
          </Item>
          {exportAllowed &&
            EXPORT_FORMATS.map(({ format, label, icon }) => (
              <Item
                key={format}
                value={`Export ${label}`}
                icon={icon}
                onSelect={run(() => {
                  exportRoom(format)
                })}
              >
                Export as {label}
              </Item>
            ))}
          <Item
            value="Leave room"
            icon="sign-out"
            onSelect={run(() => {
              setLeaveConfirmOpen(true)
            })}
          >
            Leave room
          </Item>
          {isHost && (
            <Item
              value="Delete room"
              icon="trash"
              onSelect={() => {
                go('delete-room')
              }}
            >
              Delete room…
            </Item>
          )}
        </Group>
      )}

      {solo && (
        <Group heading="Solo workspace">
          <Item
            value="Share as room"
            keywords={['invite', 'room', 'link']}
            icon="live-share"
            onSelect={run(() => {
              setShareOpen(true)
            })}
          >
            Share as room
          </Item>
          {SOLO_EXPORT_FORMATS.map(({ format, label, icon }) => (
            <Item
              key={format}
              value={`Export ${label}`}
              icon={icon}
              onSelect={run(() => {
                exportSolo(format)
              })}
            >
              Export as {label}
            </Item>
          ))}
          <Item
            value="Discard solo workspace"
            keywords={['delete', 'clear', 'remove', 'erase']}
            icon="trash"
            onSelect={() => {
              go('discard-solo')
            }}
          >
            Discard solo workspace…
          </Item>
        </Group>
      )}

      {!solo && (
        <Group heading="Notifications">
          <Item
            value="Notifications: Show"
            keywords={['bell', 'alerts']}
            icon="bell"
            onSelect={run(() => {
              setNotificationsOpen(true)
            })}
          >
            Notifications: Show
          </Item>
          <Item
            value="Notifications: Clear all"
            keywords={['bell', 'alerts']}
            icon="clear-all"
            onSelect={run(clearNotifications)}
          >
            Notifications: Clear all
          </Item>
          <Item
            value="Notifications: Toggle do not disturb"
            keywords={['bell', 'mute', 'quiet', 'dnd']}
            icon="bell-slash"
            onSelect={run(() => {
              setDnd(!useNotifications.getState().dnd)
            })}
          >
            Notifications: Toggle do not disturb
          </Item>
        </Group>
      )}

      <Group heading="View">
        {!solo && (
          <Item
            value="Toggle chat"
            icon="comment-discussion"
            onSelect={run(() => {
              shell.toggleChat()
            })}
          >
            Toggle chat panel
          </Item>
        )}
        <Item
          value="Toggle terminal"
          keywords={['console', 'shell', 'command line']}
          icon="terminal"
          shortcut="toggleTerminal"
          onSelect={run(() => {
            shell.toggleTerminal(!terminalOpen)
          })}
        >
          {terminalOpen ? 'Hide terminal' : 'Show terminal'}
        </Item>
        <Item
          value="Terminal: New terminal"
          keywords={['console', 'shell', 'open', 'create']}
          icon="add"
          shortcut="newTerminal"
          onSelect={run(() => {
            newTerminal()
            shell.toggleTerminal(true)
          })}
        >
          Terminal: New terminal
        </Item>
        <Item
          value="Terminal: Split terminal"
          keywords={['console', 'shell', 'side by side']}
          icon="split-horizontal"
          shortcut={mac ? '⌃⇧5' : 'Ctrl+Shift+5'}
          onSelect={run(() => {
            ensureTerminal()
            newTerminal({}, true)
            shell.toggleTerminal(true)
          })}
        >
          Terminal: Split terminal
        </Item>
        {terminalCount > 0 && (
          <Item
            value="Terminal: Kill all terminals"
            keywords={['console', 'shell', 'close', 'delete']}
            icon="trash"
            onSelect={run(killAllTerminals)}
          >
            Terminal: Kill all terminals ({terminalCount})
          </Item>
        )}
        <Item
          value="Toggle side bar"
          icon="layout-sidebar-left"
          onSelect={run(() => {
            shell.toggleSideBar()
          })}
        >
          Toggle side bar
        </Item>
        <Item
          value="Show explorer"
          icon="files"
          onSelect={run(() => {
            shell.showView('explorer')
          })}
        >
          Show Explorer
        </Item>
        {!solo && (
          <Item
            value="Show people"
            icon="organization"
            onSelect={run(() => {
              shell.showView('people')
            })}
          >
            Show People
          </Item>
        )}
        <Item
          value="Show settings"
          icon="settings-gear"
          onSelect={run(() => {
            shell.showView('settings')
          })}
        >
          Show Settings
        </Item>
        <Item value="Toggle theme" icon="color-mode" onSelect={run(toggleTheme)}>
          Switch to {theme === 'dark' ? 'light' : 'dark'} theme
        </Item>
        {!installed && (
          <Item
            value="Install app"
            keywords={['download', 'pwa', 'home screen', 'desktop']}
            icon="desktop-download"
            onSelect={run(() => void installApp())}
          >
            Install Codehop app
          </Item>
        )}
      </Group>
    </>
  )
}
