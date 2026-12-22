import { formatDuration, VOICE_LIMITS, type VoiceInfo } from '@codehop/shared'
import { useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { startedPlaying } from '@/lib/chat/voicePlayback'
import { canShareFiles } from '@/lib/files/secure'
import { loadMedia } from '@/lib/files/transfers'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useFileTransfers } from '@/store/fileTransfers'
import { useAutoLoad } from './useAutoLoad'

/** Nothing measured: a flat line. */
const FLAT = '1'.repeat(VOICE_LIMITS.peaks)

function Waveform({ peaks, progress }: { peaks: string; progress: number }) {
  const digits = peaks === '' ? FLAT : peaks
  const bars = Array.from({ length: digits.length }, (_, i) => parseInt(digits.charAt(i), 16) / 15)
  return (
    <span className="flex h-7 items-center gap-[2px]" aria-hidden>
      {bars.map((level, i) => (
        <span
          key={i}
          className={cn(
            'min-w-0 flex-1 rounded-full',
            i / bars.length < progress ? 'bg-button' : 'bg-muted opacity-45',
          )}
          style={{ height: `${String(12 + level * 88)}%` }}
        />
      ))}
    </span>
  )
}

/** A voice message: play or pause, its waveform to jump around in, and how long it is. */
export function VoiceMessage({
  message,
  voice,
  url,
  isOwn,
  onBroken,
}: {
  message: ChatEntry
  voice: VoiceInfo
  /** Undefined until this page has it. */
  url: string | undefined
  isOwn: boolean
  onBroken: () => void
}) {
  const area = useAutoLoad(message, isOwn)
  const audio = useRef<HTMLAudioElement>(null)
  const download = useFileTransfers((s) => s.downloads[message.id])
  const [playing, setPlaying] = useState(false)
  /** Pressed play before it was here: it starts when it arrives. */
  const [wanted, setWanted] = useState(false)
  const [atMs, setAtMs] = useState(0)

  const total = Math.max(1, voice.durationMs)
  const loading =
    url === undefined &&
    download !== undefined &&
    download.status !== 'done' &&
    download.status !== 'failed'
  const loadable = !isOwn && message.fileAvailable !== false && canShareFiles()
  const problem =
    url !== undefined
      ? null
      : message.fileAvailable === false
        ? isOwn
          ? 'No longer available'
          : `No longer available — ask ${message.authorName} to send it again.`
        : isOwn
          ? 'Recorded in another tab of yours'
          : download?.status === 'failed'
            ? (download.error ?? 'It couldn’t be loaded.')
            : null

  function toggle() {
    const el = audio.current
    if (!el) {
      setWanted(true)
      loadMedia(message.id)
    } else if (el.paused) {
      el.play().catch(() => {
        setPlaying(false)
      })
    } else el.pause()
  }

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-0.5" data-testid="voice-message">
      <div ref={area} className="flex w-[240px] max-w-full items-center gap-2.5">
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play voice message'}
          data-testid="voice-play"
          disabled={url === undefined && !loadable}
          onClick={toggle}
          className="bg-button text-button-fg hover:bg-button-hover flex size-9 shrink-0 items-center justify-center rounded-full disabled:opacity-50 [@media(pointer:coarse)]:size-10"
        >
          <Codicon
            name={loading && wanted ? 'loading' : playing ? 'debug-pause' : 'play'}
            className={cn('text-[16px]!', loading && wanted && 'codicon-modifier-spin')}
          />
        </button>
        <div className="relative min-w-0 flex-1" data-no-swipe>
          <Waveform peaks={voice.peaks} progress={atMs / total} />
          <input
            type="range"
            aria-label="Position in the voice message"
            aria-valuetext={formatDuration(atMs)}
            data-testid="voice-seek"
            min={0}
            max={total}
            step={100}
            value={Math.min(atMs, total)}
            disabled={url === undefined}
            onChange={(e) => {
              const ms = Number(e.target.value)
              setAtMs(ms)
              if (audio.current) audio.current.currentTime = ms / 1000
            }}
            className="absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
          />
        </div>
        <span
          className="text-muted w-9 shrink-0 text-right font-mono text-[11px]"
          data-testid="voice-time"
        >
          {formatDuration(playing || atMs > 0 ? atMs : voice.durationMs)}
        </span>
      </div>
      {problem !== null && (
        <span className="text-muted max-w-[240px] text-[11px]" data-testid="voice-note">
          {problem}
        </span>
      )}
      {url !== undefined && (
        <audio
          ref={audio}
          src={url}
          preload="metadata"
          autoPlay={wanted}
          onPlay={(e) => {
            startedPlaying(e.currentTarget)
            setPlaying(true)
          }}
          onPause={() => {
            setPlaying(false)
          }}
          onTimeUpdate={(e) => {
            setAtMs(e.currentTarget.currentTime * 1000)
          }}
          onEnded={(e) => {
            e.currentTarget.currentTime = 0
            setAtMs(0)
            setPlaying(false)
          }}
          onError={onBroken}
        />
      )}
    </div>
  )
}
