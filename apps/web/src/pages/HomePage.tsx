import {
  extractRoomCode,
  LIMITS,
  parseRoomExport,
  type JoinMode,
  type RoomExport,
  type RoomSettings,
} from '@codehop/shared'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useNavigate } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { PeopleSection } from '@/components/home/PeopleSection'
import { NameField } from '@/components/NameField'
import { RoomCodeInput } from '@/components/RoomCodeInput'
import { StatusBar } from '@/components/shell/StatusBar'
import { WakeBanner } from '@/components/WakeBanner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { installApp, useInstall } from '@/lib/install'
import { createRoom, ensureName, joinRoom, leaveRoom, startSession } from '@/lib/session'
import { soloTabCount } from '@/lib/solo/soloSession'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'

// Loaded on first use, to keep the home page's first download small.
const ScanDialog = lazy(() =>
  import('@/components/share/ScanDialog').then((m) => ({ default: m.ScanDialog })),
)
const ImportDialog = lazy(() =>
  import('@/components/home/ImportDialog').then((m) => ({ default: m.ImportDialog })),
)

export function HomePage() {
  const navigate = useNavigate()
  const savedName = usePrefs((s) => s.displayName)
  const installed = useInstall((s) => s.installed)
  const [nameDraft, setNameDraft] = useState(savedName ?? '')
  const [code, setCode] = useState('')
  const [creating, setCreating] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [maxParticipants, setMaxParticipants] = useState(10)
  const [joinMode, setJoinMode] = useState<JoinMode>('auto')
  const [exportMode, setExportMode] = useState<'all' | 'none'>('all')
  const [listed, setListed] = useState(true)
  const [nameError, setNameError] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState<RoomExport | null>(null)
  const [soloTabs, setSoloTabs] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)

  const connected = useConnection((s) => s.status === 'connected')
  const info = useRoom((s) => s.info)
  const error = useRoom((s) => s.error)

  useEffect(() => {
    startSession()
  }, [])

  // Coming back to the home screen leaves the current room.
  useEffect(() => {
    if (useRoom.getState().info) leaveRoom()
  }, [])

  useEffect(() => {
    let live = true
    soloTabCount().then(
      (n) => {
        if (live) setSoloTabs(n)
      },
      // Storage this browser won't open: the button still offers a fresh start.
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])

  // After "Create room" succeeds, go to the room.
  useEffect(() => {
    if (creating && info) void navigate(`/room/${info.code}`)
  }, [creating, info, navigate])

  const validCode = extractRoomCode(code)

  function requireName(): boolean {
    const ok = ensureName(nameDraft)
    setNameError(!ok)
    if (!ok) document.getElementById('display-name')?.focus()
    return ok
  }

  function onCreate() {
    if (!requireName()) return
    const settings: Partial<RoomSettings> = {
      maxParticipants: Math.min(
        LIMITS.maxParticipants,
        Math.max(LIMITS.minParticipants, Math.round(maxParticipants) || 10),
      ),
      joinMode,
      exportPolicy: { mode: exportMode, allowed: [] },
      listed,
    }
    setCreating(true)
    createRoom(settings)
  }

  function onJoin() {
    if (validCode === null || !requireName()) return
    joinRoom(validCode)
    void navigate(`/room/${validCode}`)
  }

  function onScanned(scanned: string) {
    setScanning(false)
    joinRoom(scanned)
    void navigate(`/room/${scanned}`)
  }

  async function onFile(file: File) {
    if (file.size > MAX_IMPORT_BYTES) {
      toast.error('This file is too large to be a Codehop export.')
      return
    }
    const parsed = parseRoomExport(await file.text())
    if (!parsed.ok) {
      toast.error(parsed.message)
      return
    }
    setImporting(parsed.value)
  }

  function onImport(includeChat: boolean) {
    if (!importing || !requireName()) return
    const { settings } = importing
    setImporting(null)
    setCreating(true)
    createRoom(
      {
        maxParticipants: settings.maxParticipants,
        joinMode: settings.joinMode,
        // The original allow-list named people from the old room: start it empty (host only).
        exportPolicy: { mode: settings.exportPolicy.mode, allowed: [] },
      },
      { data: importing, includeChat },
    )
  }

  const createError = creating && error ? error.message : null

  return (
    <div className="flex h-full flex-col">
      {/* Centred with auto margins, not align-items: centre, which pushes the top of a page taller
          than the window above the scroll origin, out of reach. */}
      <main className="bg-editor flex flex-1 justify-center overflow-y-auto px-4 py-10">
        <div className="w-full max-w-[720px] sm:my-auto">
          <header className="mb-8 text-center">
            <div className="mb-3 inline-flex items-center gap-3">
              <img src="/favicon.svg" alt="" className="size-10" />
              <h1 className="text-fg-strong text-3xl font-light tracking-tight">Codehop</h1>
            </div>
            <p className="text-muted">
              Share text and code instantly. Nothing is stored. When the room ends, it&apos;s gone.
            </p>
            {!installed && (
              <Button
                variant="link"
                className="mt-2"
                data-testid="home-install"
                onClick={() => void installApp()}
              >
                <Codicon name="desktop-download" />
                Install the app
              </Button>
            )}
          </header>

          <WakeBanner />

          <div className="mx-auto mb-8 max-w-sm">
            <NameField
              draft={nameDraft}
              setDraft={(v) => {
                setNameDraft(v)
                setNameError(false)
              }}
              autoFocus={savedName === null}
            />
            {nameError && (
              <p className="text-error mt-1 text-xs" role="alert">
                Please enter your name first.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Create */}
            <section className="bg-sidebar border-border flex flex-col gap-3 rounded-md border p-5">
              <h2 className="section-title">Start</h2>
              <Button size="touch" onClick={onCreate} disabled={creating && !error}>
                <Codicon name="add" />
                {creating && !error
                  ? connected
                    ? 'Creating…'
                    : 'Waiting for server…'
                  : 'Create room'}
              </Button>
              {createError && (
                <p className="text-error text-xs" role="alert">
                  {createError}
                </p>
              )}

              <button
                type="button"
                className="text-muted hover:text-fg flex items-center gap-1 self-start text-xs"
                aria-expanded={showSettings}
                onClick={() => {
                  setShowSettings((v) => !v)
                }}
              >
                <Codicon name={showSettings ? 'chevron-down' : 'chevron-right'} />
                Room settings
              </button>
              {showSettings && (
                <div className="flex flex-col gap-3 text-xs">
                  <label className="flex items-center justify-between gap-2">
                    <span>Max participants</span>
                    <Input
                      type="number"
                      min={LIMITS.minParticipants}
                      max={LIMITS.maxParticipants}
                      value={maxParticipants}
                      onChange={(e) => {
                        setMaxParticipants(Number(e.target.value))
                      }}
                      className="w-20"
                    />
                  </label>
                  <fieldset className="flex items-center justify-between gap-2">
                    <legend className="sr-only">Join mode</legend>
                    <span>Join mode</span>
                    <div className="flex gap-3">
                      {(['auto', 'ask'] as const).map((m) => (
                        <label key={m} className="flex items-center gap-1">
                          <input
                            type="radio"
                            name="joinMode"
                            checked={joinMode === m}
                            onChange={() => {
                              setJoinMode(m)
                            }}
                          />
                          {m === 'auto' ? 'Join instantly' : 'Ask me first'}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className="flex items-center justify-between gap-2">
                    <span>Who can export</span>
                    <select
                      value={exportMode}
                      onChange={(e) => {
                        setExportMode(e.target.value === 'none' ? 'none' : 'all')
                      }}
                      className="bg-input text-input-fg border-input-border h-[26px] rounded-[2px] border px-1"
                    >
                      <option value="all">Everyone</option>
                      <option value="none">Only me (host)</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span>Your people can see and join</span>
                    <input
                      type="checkbox"
                      data-testid="create-listed"
                      checked={listed}
                      onChange={(e) => {
                        setListed(e.target.checked)
                      }}
                    />
                  </label>
                </div>
              )}

              <Button
                variant="secondary"
                size="touch"
                className="mt-auto w-full"
                onClick={() => fileRef.current?.click()}
                data-testid="import-button"
              >
                <Codicon name="json" />
                Create from export (.json)
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                data-testid="import-file"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void onFile(file)
                }}
              />
            </section>

            {/* Join */}
            <section className="bg-sidebar border-border flex flex-col gap-3 rounded-md border p-5">
              <h2 className="section-title">Join</h2>
              <RoomCodeInput id="room-code" value={code} onChange={setCode} onSubmit={onJoin} />
              <Button size="touch" onClick={onJoin} disabled={validCode === null}>
                <Codicon name="arrow-right" />
                Join room
              </Button>
              <Button
                variant="secondary"
                size="touch"
                className="w-full"
                onClick={() => {
                  if (requireName()) setScanning(true)
                }}
              >
                <Codicon name="device-camera" />
                Scan QR code
              </Button>
              <p className="text-muted mt-auto text-xs">
                Got a link? Just open it, or paste it in the box above.
              </p>
            </section>

            {/* Solo: no room, no name, no server needed. */}
            <section className="bg-sidebar border-border flex flex-col gap-3 rounded-md border p-5 sm:col-span-2 sm:flex-row sm:items-center sm:gap-6">
              <div className="flex flex-1 flex-col gap-1">
                <h2 className="section-title">Solo</h2>
                <p className="text-muted text-xs">
                  Code on your own, even offline. Your tabs stay on this device.
                </p>
              </div>
              <Button size="touch" data-testid="start-solo" onClick={() => void navigate('/solo')}>
                <Codicon name="code" />
                {soloTabs === 0
                  ? 'Start coding'
                  : `Continue coding · ${String(soloTabs)} ${soloTabs === 1 ? 'tab' : 'tabs'}`}
              </Button>
            </section>
          </div>

          <PeopleSection beforeJoin={requireName} />
        </div>
      </main>
      <StatusBar />
      <Suspense fallback={null}>
        {scanning && <ScanDialog open={scanning} onOpenChange={setScanning} onCode={onScanned} />}
        {importing && (
          <ImportDialog
            data={importing}
            onOpenChange={(open) => {
              if (!open) setImporting(null)
            }}
            onCreate={onImport}
          />
        )}
      </Suspense>
    </div>
  )
}

/** A full export is at most ~10 MB of tabs plus ~50 MB of chat. */
const MAX_IMPORT_BYTES = 64 * 1024 * 1024
