import { extractRoomCode, formatRoomCode } from '@codehop/shared'
import { lazy, Suspense, useEffect } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { StatusBar } from '@/components/shell/StatusBar'
import { WakeBanner } from '@/components/WakeBanner'
import { EXPORT_FORMATS, downloadExport } from '@/lib/export/exportRoom'
import { Button } from '@/components/ui/button'
import { clearRoomError, joinRoom, leaveRoom, startSession } from '@/lib/session'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom, type RoomErrorCode } from '@/store/room'

// The workspace (resizable panels, and later the editors) is loaded only when entering a room.
const RoomShell = lazy(() =>
  import('@/components/shell/RoomShell').then((m) => ({ default: m.RoomShell })),
)

interface ErrorCopy {
  title: string
  hint?: string
  icon?: string
  /** Label of the button that tries again, if trying again can help. */
  retry?: string
}

const ERRORS: Partial<Record<RoomErrorCode, ErrorCopy>> = {
  not_found: {
    title: 'Room not found',
    hint: 'Check the code. The room may have ended, or the code may be mistyped.',
    retry: 'Try again',
  },
  full: {
    title: 'Room is full',
    hint: 'Ask the host to raise the participant limit, then try again.',
    retry: 'Try again',
  },
  blocked: {
    title: 'You were removed from this room',
    hint: 'The host removed you, so you can’t rejoin this room.',
    icon: 'circle-slash',
  },
  rate_limited: {
    title: 'Too many attempts',
    hint: 'Wait a minute, then try again.',
    retry: 'Try again',
  },
  denied: {
    title: 'The host declined your request',
    hint: 'You can ask again if you think that was a mistake.',
    retry: 'Ask again',
  },
  expired: {
    title: 'No answer from the host',
    hint: 'Your request expired after 2 minutes. The host may be away.',
    icon: 'watch',
    retry: 'Ask again',
  },
  ended: {
    title: 'The host ended this room',
    hint: 'Its chat and tabs are gone.',
    icon: 'debug-stop',
  },
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <main className="flex flex-1 items-center justify-center px-4">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">{children}</div>
      </main>
      <StatusBar />
    </div>
  )
}

/** `/room/:code`: joins (or re-joins after a refresh) and shows the workspace. */
export function RoomPage() {
  const params = useParams()
  const navigate = useNavigate()
  const code = extractRoomCode(params.code ?? '')
  const hasName = usePrefs((s) => s.displayName !== null)
  const info = useRoom((s) => s.info)
  const error = useRoom((s) => s.error)
  const waiting = useRoom((s) => s.waiting)
  const reconnecting = useRoom((s) => s.reconnecting)
  const endedExport = useRoom((s) => s.endedExport)
  const connected = useConnection((s) => s.status === 'connected')

  useEffect(() => {
    startSession()
  }, [])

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

  if (error) {
    const copy = ERRORS[error.code] ?? {
      title: 'Could not join',
      hint: error.message,
      retry: 'Try again',
    }
    return (
      <Centered>
        <Codicon name={copy.icon ?? 'error'} className="text-error text-3xl!" />
        <h1 className="text-fg-strong text-lg" data-testid="room-error">
          {copy.title}
        </h1>
        <p className="text-muted">{copy.hint ?? error.message}</p>
        {error.code === 'ended' && endedExport && (
          <div className="flex w-full flex-col gap-2" data-testid="ended-export">
            <p className="text-fg text-[13px]">
              Save what was in the room before you leave this page. Nothing else is kept.
            </p>
            {EXPORT_FORMATS.map(({ format, label, icon }) => (
              <Button
                key={format}
                variant="secondary"
                size="touch"
                onClick={() => void downloadExport(format, endedExport)}
              >
                <Codicon name={icon} />
                Export {label}
              </Button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          {copy.retry !== undefined && (
            <Button
              variant="secondary"
              size="touch"
              onClick={() => {
                clearRoomError()
                joinRoom(code)
              }}
            >
              {copy.retry}
            </Button>
          )}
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
      </Centered>
    )
  }

  if (reconnecting) {
    return (
      <Centered>
        <Codicon name="loading" className="codicon-modifier-spin text-3xl!" />
        <h1 className="text-fg-strong text-lg" data-testid="room-reconnecting">
          Reconnecting to the room…
        </h1>
        <p className="text-muted">
          The server restarted. <span className="font-mono">{formatRoomCode(code)}</span> comes back
          as soon as someone who still has it open reconnects.
        </p>
        <Button
          variant="secondary"
          size="touch"
          onClick={() => {
            leaveRoom()
            void navigate('/')
          }}
        >
          Cancel
        </Button>
      </Centered>
    )
  }

  if (waiting) {
    return (
      <Centered>
        <Codicon name="loading" className="codicon-modifier-spin text-3xl!" />
        <h1 className="text-fg-strong text-lg" data-testid="room-waiting">
          Waiting for the host…
        </h1>
        <p className="text-muted">
          The host of <span className="font-mono">{formatRoomCode(code)}</span> has been asked to
          let you in. This page updates by itself.
        </p>
        <Button
          variant="secondary"
          size="touch"
          onClick={() => {
            leaveRoom()
            void navigate('/')
          }}
        >
          Cancel
        </Button>
      </Centered>
    )
  }

  return (
    <Centered>
      <WakeBanner />
      <Codicon name="loading" className="codicon-modifier-spin text-3xl!" />
      <p className="text-fg">
        {connected ? 'Joining' : 'Connecting to'}{' '}
        <span className="font-mono">{formatRoomCode(code)}</span>…
      </p>
    </Centered>
  )
}
