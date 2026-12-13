import { extractRoomCode, formatRoomCode, type ErrorCode } from '@codeshare/shared'
import { lazy, Suspense, useEffect } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { StatusBar } from '@/components/shell/StatusBar'
import { Button } from '@/components/ui/button'
import { clearRoomError, joinRoom } from '@/lib/session'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'

// The workspace (resizable panels, and later the editors) is loaded only when entering a room.
const RoomShell = lazy(() =>
  import('@/components/shell/RoomShell').then((m) => ({ default: m.RoomShell })),
)

const ERROR_TITLES: Partial<Record<ErrorCode, string>> = {
  not_found: 'Room not found',
  full: 'Room is full',
  blocked: 'You were removed from this room',
  rate_limited: 'Too many attempts',
}

const ERROR_HINTS: Partial<Record<ErrorCode, string>> = {
  not_found: 'Check the code. The room may have ended, or the code may be mistyped.',
  full: 'Ask the host to raise the participant limit, then try again.',
  blocked: 'The host removed you. You can’t rejoin this room.',
  rate_limited: 'Wait a minute, then try again.',
}

/** `/room/:code` — joins (or re-joins after a refresh) and shows the workspace. */
export function RoomPage() {
  const params = useParams()
  const code = extractRoomCode(params.code ?? '')
  const hasName = usePrefs((s) => s.displayName !== null)
  const info = useRoom((s) => s.info)
  const error = useRoom((s) => s.error)
  const connected = useConnection((s) => s.status === 'connected')

  useEffect(() => {
    if (code !== null && hasName && !useRoom.getState().error) joinRoom(code)
  }, [code, hasName])

  if (code === null) return <Navigate to="/" replace />
  // First visit without a name: the link page asks for it.
  if (!hasName) return <Navigate to={`/r/${code}`} replace />
  if (params.code !== code) return <Navigate to={`/room/${code}`} replace />

  if (info?.code === code) {
    return (
      <Suspense fallback={<div className="bg-editor h-full" />}>
        <RoomShell />
      </Suspense>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <main className="flex flex-1 items-center justify-center px-4">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          {error ? (
            <>
              <Codicon name="error" className="text-error text-3xl!" />
              <h1 className="text-fg-strong text-lg" data-testid="room-error">
                {ERROR_TITLES[error.code] ?? 'Could not join'}
              </h1>
              <p className="text-muted">{ERROR_HINTS[error.code] ?? error.message}</p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="touch"
                  onClick={() => {
                    clearRoomError()
                    joinRoom(code)
                  }}
                >
                  Try again
                </Button>
                <Button asChild size="touch">
                  <Link
                    to="/"
                    onClick={() => {
                      clearRoomError()
                    }}
                  >
                    Go to home
                  </Link>
                </Button>
              </div>
            </>
          ) : (
            <>
              <Codicon name="loading" className="codicon-modifier-spin text-3xl!" />
              <p className="text-fg">
                {connected ? 'Joining' : 'Connecting to'}{' '}
                <span className="font-mono">{formatRoomCode(code)}</span>…
              </p>
            </>
          )}
        </div>
      </main>
      <StatusBar />
    </div>
  )
}
