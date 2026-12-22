import type { FileKind } from '@/lib/files/kinds'
import { AUTO_DOWNLOAD_SIZES_MB, setChatFilePrefs, useChatFilePrefs } from '@/store/chatFilePrefs'
import { Row, Select, Toggle } from './settingsControls'

const KINDS: { kind: FileKind; label: string }[] = [
  { kind: 'image', label: 'Pictures' },
  { kind: 'video', label: 'Videos' },
  { kind: 'audio', label: 'Audio' },
  { kind: 'document', label: 'Documents' },
  { kind: 'other', label: 'Everything else' },
]

const SIZES = AUTO_DOWNLOAD_SIZES_MB.map((n) => ({ value: n, label: `${String(n)} MB` }))

/** What this browser does with files shared in chat: saved here, never sent to the room. */
export function ChatFilesSection() {
  const prefs = useChatFilePrefs()
  return (
    <section data-testid="chat-files-settings">
      <h3 className="text-fg-strong px-5 pb-1 text-[11px] font-bold uppercase">Files in chat</h3>
      <Row label="Show pictures and videos" htmlFor="setting-show-media">
        <Toggle
          id="setting-show-media"
          checked={prefs.showMedia}
          onChange={(showMedia) => {
            setChatFilePrefs({ showMedia })
          }}
        />
      </Row>
      <p className="text-muted px-5 pb-1 text-[11px]">
        They load by themselves, voice messages too, usually straight from the sender’s device,
        which can then see your IP address. Off: each one loads when you tap it.
      </p>
      <Row label="Download new files automatically" htmlFor="setting-auto-download">
        <Toggle
          id="setting-auto-download"
          checked={prefs.autoDownload}
          onChange={(autoDownload) => {
            setChatFilePrefs({ autoDownload })
          }}
        />
      </Row>
      {prefs.autoDownload && (
        <>
          <fieldset className="px-5 py-1">
            <legend className="text-muted text-xs">File types</legend>
            {KINDS.map(({ kind, label }) => (
              <label
                key={kind}
                className="text-fg flex items-center gap-2 py-1 text-xs [@media(pointer:coarse)]:min-h-9"
              >
                <input
                  type="checkbox"
                  data-testid={`setting-auto-${kind}`}
                  checked={prefs.kinds[kind]}
                  onChange={(e) => {
                    setChatFilePrefs({ kinds: { ...prefs.kinds, [kind]: e.target.checked } })
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <Row label="Largest file" htmlFor="setting-auto-size">
            <Select
              id="setting-auto-size"
              value={prefs.maxMb}
              options={SIZES}
              onChange={(maxMb) => {
                setChatFilePrefs({ maxMb })
              }}
            />
          </Row>
          <p className="text-muted px-5 text-[11px]">
            Files others share while you’re in the room go to your downloads folder. Your browser
            may ask once to allow several downloads. “Everything else” includes programs and
            archives.
          </p>
        </>
      )}
    </section>
  )
}
