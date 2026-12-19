import { lazy, Suspense, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { enterSolo, leaveSolo } from '@/lib/solo/soloSession'

// The same workspace as a room, loaded once the solo tabs are read back.
const RoomShell = lazy(() =>
  import('@/components/shell/RoomShell').then((m) => ({ default: m.RoomShell })),
)

type State = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string }

/** `/solo`: the editor on its own, with its tabs kept on this device. */
export function SoloPage() {
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    let live = true
    enterSolo().then(
      () => {
        if (live) setState({ status: 'ready' })
      },
      (error: unknown) => {
        if (live) setState({ status: 'error', message: String(error) })
      },
    )
    return () => {
      live = false
      leaveSolo()
    }
  }, [])

  if (state.status === 'ready') {
    return (
      <Suspense fallback={<div className="bg-editor h-full" />}>
        <RoomShell />
      </Suspense>
    )
  }

  return (
    <main className="bg-editor flex h-full items-center justify-center px-4">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        {state.status === 'loading' ? (
          <>
            <Codicon name="loading" className="codicon-modifier-spin text-3xl!" />
            <p className="text-fg" data-testid="solo-loading">
              Opening your tabs…
            </p>
          </>
        ) : (
          <>
            <Codicon name="error" className="text-error text-3xl!" />
            <h1 className="text-fg-strong text-lg" data-testid="solo-error">
              Couldn&apos;t open the solo workspace
            </h1>
            <p className="text-muted">
              This browser didn&apos;t let Codehop read its storage on this device (private browsing
              can do this).
            </p>
            <p className="text-muted font-mono text-xs">{state.message}</p>
            <Button asChild size="touch">
              <Link to="/">Go to home</Link>
            </Button>
          </>
        )}
      </div>
    </main>
  )
}
