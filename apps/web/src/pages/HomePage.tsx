import { extractRoomCode, LIMITS, type JoinMode, type RoomSettings } from '@codeshare/shared'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { NameField } from '@/components/NameField'
import { RoomCodeInput } from '@/components/RoomCodeInput'
import { StatusBar } from '@/components/shell/StatusBar'
import { WakeBanner } from '@/components/WakeBanner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { createRoom, ensureName, joinRoom, leaveRoom } from '@/lib/session'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'

export function HomePage() {
  const navigate = useNavigate()
  const savedName = usePrefs((s) => s.displayName)
  const [nameDraft, setNameDraft] = useState(savedName ?? '')
  const [code, setCode] = useState('')
  const [creating, setCreating] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [maxParticipants, setMaxParticipants] = useState(10)
  const [joinMode, setJoinMode] = useState<JoinMode>('auto')
  const [exportMode, setExportMode] = useState<'all' | 'none'>('all')
  const [nameError, setNameError] = useState(false)

  const connected = useConnection((s) => s.status === 'connected')
  const info = useRoom((s) => s.info)
  const error = useRoom((s) => s.error)

  // Coming back to the home screen leaves the current room.
  useEffect(() => {
    if (useRoom.getState().info) leaveRoom()
  }, [])

  // After "Create room" succeeds, go to the room.
  useEffect(() => {
    if (creating && info) void navigate(`/room/${info.code}`)
  }, [creating, info, navigate])

  const validCode = extractRoomCode(code)

  function requireName(): boolean {
    const ok = ensureName(nameDraft)
    setNameError(!ok)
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
    }
    setCreating(true)
    createRoom(settings)
  }

  function onJoin() {
    if (validCode === null || !requireName()) return
    joinRoom(validCode)
    void navigate(`/room/${validCode}`)
  }

  const createError = creating && error ? error.message : null

  return (
    <div className="flex h-full flex-col">
      <main className="bg-editor flex flex-1 items-start justify-center overflow-y-auto px-4 py-10 sm:items-center">
        <div className="w-full max-w-[720px]">
          <header className="mb-8 text-center">
            <div className="mb-3 inline-flex items-center gap-3">
              <img src="/favicon.svg" alt="" className="size-10" />
              <h1 className="text-fg-strong text-3xl font-light tracking-tight">CodeShare</h1>
            </div>
            <p className="text-muted">
              Share text and code instantly. Nothing is stored. When the room ends, it&apos;s gone.
            </p>
          </header>

          <WakeBanner />

          <div className="mx-auto mb-8 max-w-sm">
            <NameField draft={nameDraft} setDraft={setNameDraft} autoFocus={savedName === null} />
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
                </div>
              )}

              <Tooltip content="Coming soon">
                <span className="mt-auto">
                  <Button variant="secondary" disabled className="w-full">
                    <Codicon name="json" />
                    Create from export (.json)
                  </Button>
                </span>
              </Tooltip>
            </section>

            {/* Join */}
            <section className="bg-sidebar border-border flex flex-col gap-3 rounded-md border p-5">
              <h2 className="section-title">Join</h2>
              <RoomCodeInput id="room-code" value={code} onChange={setCode} onSubmit={onJoin} />
              <Button size="touch" onClick={onJoin} disabled={validCode === null}>
                <Codicon name="arrow-right" />
                Join room
              </Button>
              <Tooltip content="Coming soon">
                <span>
                  <Button variant="secondary" disabled className="w-full">
                    <Codicon name="device-camera" />
                    Scan QR code
                  </Button>
                </span>
              </Tooltip>
              <p className="text-muted mt-auto text-xs">
                Got a link? Just open it, or paste it in the box above.
              </p>
            </section>
          </div>
        </div>
      </main>
      <StatusBar />
    </div>
  )
}
