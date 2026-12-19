import { lazy, Suspense, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { requestSoloTakeover } from '@/lib/solo/soloLock'
import { enterSolo, leaveSolo } from '@/lib/solo/soloSession'

// The same workspace as a room, loaded once the solo tabs are read back.
const RoomShell = lazy(() =>
  import('@/components/shell/RoomShell').then((m) => ({ default: m.RoomShell })),
)

type State =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'busy' }
  | { status: 'error'; message: string }

/** `/solo`: the editor on its own, with its tabs kept on this device. */
export function SoloPage() {
  const [state, setState] = useState<State>({ status: 'loading' })
  // Bumped by "Use it here": opens the workspace again once the other tab has let go.
  const [attempt, setAttempt] = useState(0)
  const [takingOver, setTakingOver] = useState(false)

  useEffect(() => {
    let live = true
    enterSolo(() => {
      // Another browser tab took it over: the workspace is already closed here.
      if (!live) return
      live = false
      setState({ status: 'busy' })
      // Taken back while this tab was still opening it: "Use it here" works again.
      setTakingOver(false)
    }).then(
      (result) => {
        if (!live) return
        setState({ status: result === 'ok' ? 'ready' : 'busy' })
        setTakingOver(false)
      },
      (error: unknown) => {
        if (!live) return
        setState({ status: 'error', message: String(error) })
        setTakingOver(false)
      },
    )
    return () => {
      live = false
      leaveSolo()
    }
  }, [attempt])

  const takeOver = () => {
    setTakingOver(true)
    void requestSoloTakeover().then(() => {
      setAttempt((n) => n + 1)
    })
  }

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
        ) : state.status === 'busy' ? (
          <>
            <Codicon name="multiple-windows" className="text-muted text-3xl!" />
            <h1 className="text-fg-strong text-lg" data-testid="solo-busy">
              Solo is open in another tab
            </h1>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="touch" disabled={takingOver} onClick={takeOver}>
                {takingOver && <Codicon name="loading" className="codicon-modifier-spin" />}
                Use it here
              </Button>
              <Button asChild size="touch" variant="secondary">
                <Link to="/">Go to home</Link>
              </Button>
            </div>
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
