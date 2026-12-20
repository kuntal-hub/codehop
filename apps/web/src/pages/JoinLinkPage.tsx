import { extractRoomCode, formatRoomCode } from '@codehop/shared'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { NameField } from '@/components/NameField'
import { StatusBar } from '@/components/shell/StatusBar'
import { Button } from '@/components/ui/button'
import { ensureName, joinRoom, startSession } from '@/lib/session'
import { usePrefs } from '@/store/prefs'

/** `/r/:code` — one-screen "Join K7Q-4MX as [name]" confirmation. */
export function JoinLinkPage() {
  const params = useParams()
  const navigate = useNavigate()
  const code = extractRoomCode(params.code ?? '')
  const savedName = usePrefs((s) => s.displayName)
  const [nameDraft, setNameDraft] = useState(savedName ?? '')
  const [nameError, setNameError] = useState(false)

  useEffect(() => {
    startSession()
  }, [])

  function onJoin() {
    if (code === null) return
    if (!ensureName(nameDraft)) {
      setNameError(true)
      return
    }
    joinRoom(code)
    void navigate(`/room/${code}`, { replace: true })
  }

  return (
    <div className="flex h-full flex-col">
      <main className="flex flex-1 items-center justify-center px-4">
        <div className="bg-sidebar border-border flex w-full max-w-sm flex-col gap-5 rounded-md border p-6">
          {code === null ? (
            <>
              <h1 className="text-fg-strong text-lg">That link doesn&apos;t look right</h1>
              <p className="text-muted">The room code in this link is not valid.</p>
              <Button asChild size="touch">
                <Link to="/">Go to home</Link>
              </Button>
            </>
          ) : (
            <>
              <h1 className="text-fg-strong text-center text-lg">
                Join{' '}
                <span className="font-mono tracking-wider" data-testid="link-code">
                  {formatRoomCode(code)}
                </span>
                {savedName !== null && (
                  <>
                    {' '}
                    as <span className="font-semibold">{savedName}</span>
                  </>
                )}
              </h1>
              <NameField
                draft={nameDraft}
                setDraft={(v) => {
                  setNameDraft(v)
                  setNameError(false)
                }}
                autoFocus={savedName === null}
                onSubmit={onJoin}
              />
              {nameError && (
                <p className="text-error -mt-3 text-xs" role="alert">
                  Please enter your name first.
                </p>
              )}
              <Button size="touch" onClick={onJoin}>
                <Codicon name="arrow-right" />
                Join room
              </Button>
              <Link to="/" className="text-link text-center text-xs hover:underline">
                Cancel
              </Link>
            </>
          )}
        </div>
      </main>
      <StatusBar />
    </div>
  )
}
