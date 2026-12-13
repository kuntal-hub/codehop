import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'

const JOIN_MODE = { auto: 'Join instantly', ask: 'Ask host first' } as const
const EXPORT_MODE = { all: 'Everyone', selected: 'Selected people', none: 'Host only' } as const

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-5 py-1.5">
      <span className="text-muted text-xs">{label}</span>
      <span className="text-fg text-xs">{children}</span>
    </div>
  )
}

export function SettingsView() {
  const settings = useRoom((s) => s.info?.settings)
  const theme = usePrefs((s) => s.theme)
  const toggleTheme = usePrefs((s) => s.toggleTheme)
  const autoCopy = usePrefs((s) => s.autoCopy)
  const setAutoCopy = usePrefs((s) => s.setAutoCopy)

  return (
    <div className="flex flex-col gap-4 pb-4">
      <section>
        <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Preferences</h3>
        <Row label="Theme">
          <button type="button" className="text-link hover:underline" onClick={toggleTheme}>
            {theme === 'dark' ? 'Dark' : 'Light'}
          </button>
        </Row>
        <Row label="Auto-copy new messages">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={autoCopy}
              onChange={(e) => {
                setAutoCopy(e.target.checked)
              }}
            />
            {autoCopy ? 'On' : 'Off'}
          </label>
        </Row>
      </section>
      {settings && (
        <section>
          <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Room</h3>
          <Row label="Max participants">{settings.maxParticipants}</Row>
          <Row label="Join mode">{JOIN_MODE[settings.joinMode]}</Row>
          <Row label="Export">{EXPORT_MODE[settings.exportPolicy.mode]}</Row>
        </section>
      )}
    </div>
  )
}
