import { isListed, LIMITS, type RoomSettings } from '@codehop/shared'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { deleteRoom, updateSettings } from '@/lib/admin'
import { useBrowserNotifications } from '@/lib/notifications/useBrowserNotifications'
import { discardSolo } from '@/lib/solo/soloSession'
import { enterChatMode, exitChatMode } from '@/lib/chatMode'
import { MOBILE_QUERY, useMediaQuery, useTouchDevice } from '@/lib/useMediaQuery'
import {
  deviceDefaults,
  FONT_SIZE,
  isDefaultSettings,
  resetEditorSettings,
  resolveEditorSettings,
  setEditorSetting,
  TAB_SIZES,
  useEditorPrefs,
} from '@/store/editorPrefs'
import { setChatPref, setDnd, useNotifications } from '@/store/notifications'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { useWorkspace } from '@/store/workspace'

const JOIN_MODE = { auto: 'Join instantly', ask: 'Ask host first' } as const
const EXPORT_MODE = { all: 'Everyone', selected: 'Selected people', none: 'Host only' } as const

const PARTICIPANT_OPTIONS = Array.from(
  { length: LIMITS.maxParticipants - LIMITS.minParticipants + 1 },
  (_, i) => LIMITS.minParticipants + i,
)

function Row({
  label,
  children,
  htmlFor,
}: {
  label: string
  children: ReactNode
  htmlFor?: string
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-5 py-1.5">
      <label className="text-muted text-xs" htmlFor={htmlFor}>
        {label}
      </label>
      <span className="text-fg text-xs">{children}</span>
    </div>
  )
}

function Select<T extends string | number>({
  id,
  value,
  options,
  onChange,
}: {
  id: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <select
      id={id}
      data-testid={id}
      value={String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value)
        if (picked) onChange(picked.value)
      }}
      className="bg-input text-input-fg border-input-border focus:border-focus h-[24px] rounded-[2px] border px-1 text-xs outline-none"
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

function Toggle({
  id,
  checked,
  onChange,
}: {
  id: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <span className="flex items-center gap-1.5">
      <input
        id={id}
        data-testid={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          onChange(e.target.checked)
        }}
      />
      {checked ? 'On' : 'Off'}
    </span>
  )
}

const FONT_SIZES = Array.from(
  { length: FONT_SIZE.max - FONT_SIZE.min + 1 },
  (_, i) => FONT_SIZE.min + i,
)

/** Personal editor settings: saved in this browser, never shared with the room. */
function EditorSettingsSection() {
  const stored = useEditorPrefs((s) => s.settings)
  const touch = useTouchDevice()
  const s = resolveEditorSettings(stored, touch)
  const defaults = deviceDefaults(touch)

  return (
    <section data-testid="editor-settings">
      <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Editor</h3>
      <Row label="Font size" htmlFor="setting-font-size">
        <Select
          id="setting-font-size"
          value={s.fontSize}
          options={FONT_SIZES.map((n) => ({
            value: n,
            label: n === defaults.fontSize ? `${String(n)} (default)` : String(n),
          }))}
          onChange={(n) => {
            setEditorSetting('fontSize', n)
          }}
        />
      </Row>
      <Row label="Word wrap" htmlFor="setting-word-wrap">
        <Toggle
          id="setting-word-wrap"
          checked={s.wordWrap}
          onChange={(on) => {
            setEditorSetting('wordWrap', on)
          }}
        />
      </Row>
      {!touch && (
        <Row label="Minimap" htmlFor="setting-minimap">
          <Toggle
            id="setting-minimap"
            checked={s.minimap}
            onChange={(on) => {
              setEditorSetting('minimap', on)
            }}
          />
        </Row>
      )}
      <Row label="Suggestions while typing" htmlFor="setting-suggestions">
        <Toggle
          id="setting-suggestions"
          checked={s.suggestions}
          onChange={(on) => {
            setEditorSetting('suggestions', on)
          }}
        />
      </Row>
      {!s.suggestions && (
        <p className="text-muted px-5 text-[11px]">
          {touch ? 'With a keyboard, press' : 'Press'} Ctrl+Space to see suggestions.
        </p>
      )}
      <Row label="Line numbers" htmlFor="setting-line-numbers">
        <Toggle
          id="setting-line-numbers"
          checked={s.lineNumbers}
          onChange={(on) => {
            setEditorSetting('lineNumbers', on)
          }}
        />
      </Row>
      <Row label="Tab size" htmlFor="setting-tab-size">
        <Select
          id="setting-tab-size"
          value={s.tabSize}
          options={TAB_SIZES.map((n) => ({ value: n, label: `${String(n)} spaces` }))}
          onChange={(n) => {
            setEditorSetting('tabSize', n)
          }}
        />
      </Row>
      <Row label="Show whitespace" htmlFor="setting-whitespace">
        <Toggle
          id="setting-whitespace"
          checked={s.whitespace}
          onChange={(on) => {
            setEditorSetting('whitespace', on)
          }}
        />
      </Row>
      <p className="text-muted px-5 pt-1 text-[11px]">
        Only you see these. They're saved in this browser.
        {!isDefaultSettings(stored) && (
          <>
            {' '}
            <button
              type="button"
              className="text-link hover:underline"
              data-testid="reset-editor-settings"
              onClick={resetEditorSettings}
            >
              Reset to defaults
            </button>
          </>
        )}
      </p>
    </section>
  )
}

/** Who may export when the policy is "Selected people". */
function ExportAllowList({ settings }: { settings: RoomSettings }) {
  const members = useRoom((s) => s.members)
  const hostId = useRoom((s) => s.info?.hostMemberId)
  const others = members.filter((m) => m.memberId !== hostId)
  const allowed = new Set(settings.exportPolicy.allowed)
  if (others.length === 0) {
    return <p className="text-muted px-5 py-1 text-xs">Nobody else is here yet.</p>
  }
  return (
    <ul className="px-5 py-1" aria-label="People who may export">
      {others.map((m) => (
        <li key={m.memberId}>
          <label className="text-fg flex items-center gap-2 py-0.5 text-xs">
            <input
              type="checkbox"
              checked={allowed.has(m.memberId)}
              onChange={(e) => {
                const next = new Set(allowed)
                if (e.target.checked) next.add(m.memberId)
                else next.delete(m.memberId)
                updateSettings({ exportPolicy: { mode: 'selected', allowed: [...next] } })
              }}
            />
            {m.name}
          </label>
        </li>
      ))}
    </ul>
  )
}

function RoomSettingsSection({ settings, isHost }: { settings: RoomSettings; isHost: boolean }) {
  const online = useRoom((s) => s.members.filter((m) => m.online).length)
  const [confirmDelete, setConfirmDelete] = useState(false)

  if (!isHost) {
    return (
      <section>
        <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Room</h3>
        <Row label="Max participants">{settings.maxParticipants}</Row>
        <Row label="Join mode">{JOIN_MODE[settings.joinMode]}</Row>
        <Row label="Export">{EXPORT_MODE[settings.exportPolicy.mode]}</Row>
        <p className="text-muted px-5 pt-1 text-[11px]">Only the host can change these.</p>
      </section>
    )
  }

  return (
    <>
      <section>
        <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Room</h3>
        <Row label="Max participants" htmlFor="setting-max">
          <Select
            id="setting-max"
            value={settings.maxParticipants}
            options={PARTICIPANT_OPTIONS.map((n) => ({ value: n, label: String(n) }))}
            onChange={(maxParticipants) => {
              updateSettings({ maxParticipants })
            }}
          />
        </Row>
        {settings.maxParticipants < online && (
          <p className="text-muted px-5 text-[11px]">
            {online} people are here now. Nobody is removed; new people can't join until fewer are
            online.
          </p>
        )}
        <Row label="Join mode" htmlFor="setting-join">
          <Select
            id="setting-join"
            value={settings.joinMode}
            options={[
              { value: 'auto', label: JOIN_MODE.auto },
              { value: 'ask', label: JOIN_MODE.ask },
            ]}
            onChange={(joinMode) => {
              updateSettings({ joinMode })
            }}
          />
        </Row>
        <Row label="Who can export" htmlFor="setting-export">
          <Select
            id="setting-export"
            value={settings.exportPolicy.mode}
            options={[
              { value: 'all', label: EXPORT_MODE.all },
              { value: 'selected', label: EXPORT_MODE.selected },
              { value: 'none', label: EXPORT_MODE.none },
            ]}
            onChange={(mode) => {
              updateSettings({ exportPolicy: { mode, allowed: settings.exportPolicy.allowed } })
            }}
          />
        </Row>
        {settings.exportPolicy.mode === 'selected' && <ExportAllowList settings={settings} />}
        <Row label="Your people can see and join" htmlFor="setting-listed">
          <Toggle
            id="setting-listed"
            checked={isListed(settings)}
            onChange={(listed) => {
              updateSettings({ listed })
            }}
          />
        </Row>
        <p className="text-muted px-5 text-[11px]">
          {isListed(settings)
            ? 'People you’ve met in your rooms see you’re hosting and can join (as set above).'
            : 'Hidden: only people with the code or an invite can join.'}
        </p>
      </section>
      <section>
        <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Danger zone</h3>
        <div className="px-5 py-1">
          <Button
            variant="secondary"
            className="text-error w-full"
            data-testid="delete-room"
            onClick={() => {
              setConfirmDelete(true)
            }}
          >
            Delete room…
          </Button>
        </div>
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Delete this room for everyone?"
          description="Everyone is disconnected and the chat and tabs are gone for good. Nobody can rejoin with this code."
          confirmLabel="Delete room"
          onConfirm={deleteRoom}
        />
      </section>
    </>
  )
}

/** Solo's only destructive action: deleting everything kept on this device. */
function SoloDangerZone() {
  const [confirm, setConfirm] = useState(false)
  return (
    <section>
      <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Danger zone</h3>
      <div className="px-5 py-1">
        <Button
          variant="secondary"
          className="text-error w-full"
          data-testid="discard-solo"
          onClick={() => {
            setConfirm(true)
          }}
        >
          Discard solo workspace…
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Discard the solo workspace?"
        description="All solo tabs and their content are deleted from this device. This can't be undone."
        confirmLabel="Discard"
        onConfirm={() => void discardSolo()}
      />
    </section>
  )
}

const CHAT_NOTIFY = [
  { value: 'all', label: 'All' },
  { value: 'replies', label: 'Replies to me' },
  { value: 'off', label: 'Off' },
] as const

/** Personal notification settings: saved in this browser. */
function NotificationSettingsSection() {
  const dnd = useNotifications((s) => s.dnd)
  const chat = useNotifications((s) => s.chat)
  const browser = useBrowserNotifications()
  return (
    <section data-testid="notification-settings">
      <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Notifications</h3>
      <Row label="Browser notifications" htmlFor="setting-notify-browser">
        <Toggle id="setting-notify-browser" checked={browser.checked} onChange={browser.toggle} />
      </Row>
      {browser.hint !== null && <p className="text-muted px-5 text-[11px]">{browser.hint}</p>}
      <Row label="Chat messages" htmlFor="setting-notify-chat">
        <Select
          id="setting-notify-chat"
          value={chat}
          options={CHAT_NOTIFY}
          onChange={setChatPref}
        />
      </Row>
      <Row label="Do not disturb" htmlFor="setting-notify-dnd">
        <Toggle id="setting-notify-dnd" checked={dnd} onChange={setDnd} />
      </Row>
    </section>
  )
}

/** Only on small screens, where chat mode takes over the whole room. */
function ChatModeSection() {
  const chatMode = usePrefs((s) => s.chatMode)
  return (
    <section data-testid="chat-mode-settings">
      <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Chat mode</h3>
      <Row label="Show only the chat" htmlFor="setting-chat-mode">
        <Toggle
          id="setting-chat-mode"
          checked={chatMode}
          onChange={(on) => {
            if (on) enterChatMode()
            else exitChatMode()
          }}
        />
      </Row>
      <p className="text-muted px-5 text-[11px]">
        The room becomes a full-screen chat app: no code, no bars. Tap Exit at the top to come back.
      </p>
    </section>
  )
}

export function SettingsView() {
  const solo = useWorkspace((s) => s.mode === 'solo')
  const mobile = useMediaQuery(MOBILE_QUERY)
  const settings = useRoom((s) => s.info?.settings)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')
  const theme = usePrefs((s) => s.theme)
  const toggleTheme = usePrefs((s) => s.toggleTheme)
  const autoCopy = usePrefs((s) => s.autoCopy)
  const setAutoCopy = usePrefs((s) => s.setAutoCopy)
  const appearOffline = usePrefs((s) => s.appearOffline)
  const setAppearOffline = usePrefs((s) => s.setAppearOffline)

  return (
    <div className="flex flex-col gap-4 pb-4">
      {!solo && mobile && <ChatModeSection />}
      <section>
        <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Preferences</h3>
        <Row label="Theme">
          <button type="button" className="text-link hover:underline" onClick={toggleTheme}>
            {theme === 'dark' ? 'Dark' : 'Light'}
          </button>
        </Row>
        {/* Chat and presence need a room. */}
        {!solo && (
          <>
            <Row label="Auto-copy new messages" htmlFor="setting-autocopy">
              <Toggle id="setting-autocopy" checked={autoCopy} onChange={setAutoCopy} />
            </Row>
            <Row label="Appear offline to your people" htmlFor="setting-appear-offline">
              <Toggle
                id="setting-appear-offline"
                checked={appearOffline}
                onChange={setAppearOffline}
              />
            </Row>
          </>
        )}
      </section>
      {!solo && <NotificationSettingsSection />}
      <EditorSettingsSection />
      {!solo && settings && <RoomSettingsSection settings={settings} isHost={isHost} />}
      {solo && <SoloDangerZone />}
    </div>
  )
}
