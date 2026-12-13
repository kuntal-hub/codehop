import { formatElapsed, useWaking } from '@/lib/useWaking'
import { Codicon } from './Codicon'

/** Explains the wait when the server is asleep (Render's free tier sleeps after 15 minutes). */
export function WakeBanner() {
  const { waking, elapsedMs } = useWaking()
  if (!waking) return null
  return (
    <div
      role="status"
      data-testid="wake-banner"
      className="bg-sidebar border-border text-fg mx-auto mb-6 flex max-w-sm items-start gap-3 rounded border px-4 py-3 text-left text-sm"
    >
      <Codicon name="loading" className="codicon-modifier-spin mt-0.5 shrink-0" />
      <div>
        <p className="text-fg-strong">
          Waking the server… <span className="font-mono">{formatElapsed(elapsedMs)}</span>
        </p>
        <p className="text-muted mt-1">
          It sleeps when nobody is using it and takes about a minute to start. This page connects by
          itself.
        </p>
      </div>
    </div>
  )
}
