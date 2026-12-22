import { formatDuration, VOICE_LIMITS } from '@codehop/shared'
import { useEffect, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import type { ActiveRecording } from '@/lib/chat/voice'
import { cn } from '@/lib/utils'

/** Loudness of the last few seconds, newest on the right. */
const BARS = 48

/** Takes the message box's place while a voice message is being recorded. */
export function RecordingBar({
  recording,
  onSend,
  onCancel,
  large = false,
}: {
  recording: ActiveRecording
  onSend: () => void
  onCancel: () => void
  /** Chat mode's bigger controls. */
  large?: boolean
}) {
  const [now, setNow] = useState<{ ms: number; levels: readonly number[] }>({ ms: 0, levels: [] })
  useEffect(() => {
    const timer = setInterval(() => {
      setNow({ ms: recording.elapsedMs(), levels: recording.levels().slice(-BARS) })
    }, 100)
    return () => {
      clearInterval(timer)
    }
  }, [recording])
  const full = now.ms >= VOICE_LIMITS.maxDurationMs

  const size = large ? 'size-[46px]' : 'size-8 [@media(pointer:coarse)]:size-10'
  const icon = large ? 'text-[18px]!' : undefined
  return (
    <div
      role="group"
      aria-label="Recording a voice message"
      data-testid="recording-bar"
      className={cn(
        'flex items-center gap-2',
        !large && 'bg-input border-focus rounded-[6px] border p-1.5',
      )}
    >
      <button
        type="button"
        aria-label="Delete recording"
        title="Delete recording"
        onClick={onCancel}
        className={cn(
          'text-error hover:bg-list-hover flex shrink-0 items-center justify-center rounded-full',
          size,
        )}
      >
        <Codicon name="trash" className={icon} />
      </button>
      <span
        aria-hidden
        className={cn(
          'bg-error size-2.5 shrink-0 rounded-full',
          !full && 'animate-pulse motion-reduce:animate-none',
        )}
      />
      <span className="text-fg shrink-0 font-mono text-[13px]" data-testid="recording-time">
        {formatDuration(now.ms)}
      </span>
      {full ? (
        <span className="text-muted min-w-0 flex-1 text-[12px]">That’s the longest it can be.</span>
      ) : (
        <span
          aria-hidden
          className="flex h-6 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden"
        >
          {now.levels.map((level, i) => (
            <span
              key={i}
              className="bg-muted w-[3px] shrink-0 rounded-full"
              style={{ height: `${String(12 + Math.min(1, level * 1.6) * 88)}%` }}
            />
          ))}
        </span>
      )}
      <button
        type="button"
        // The button that started this is gone: Enter sends, and the focus isn't lost.
        autoFocus
        aria-label="Send voice message"
        title="Send voice message"
        onClick={onSend}
        className={cn(
          'bg-button text-button-fg hover:bg-button-hover flex shrink-0 items-center justify-center',
          large ? 'rounded-full' : 'rounded-[4px]',
          size,
        )}
      >
        <Codicon name="send" className={icon} />
      </button>
    </div>
  )
}
