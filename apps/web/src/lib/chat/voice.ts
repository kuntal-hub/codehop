import { VOICE_LIMITS, type VoiceInfo } from '@codehop/shared'
import { canShareFiles } from '../files/secure'

/*
 * Recording voice messages. The result is an ordinary chat file (same transfer, same limits) that
 * also says how long it is and what its waveform looks like.
 */

/** Speech needs little: about 240 KB a minute. */
const BITS_PER_SECOND = 32_000
const SAMPLE_MS = 100
/** Shorter than this is a slip of the finger. */
const MIN_DURATION_MS = 500

/** AAC first: every browser plays it, while older iPhones can't play WebM. */
const TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]
const EXTENSIONS: Partial<Record<string, string>> = {
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
}

export function canRecordVoice(): boolean {
  // Missing on insecure pages and in some browsers, despite the DOM types.
  const devices = navigator.mediaDevices as Partial<MediaDevices> | undefined
  return (
    canShareFiles() &&
    typeof MediaRecorder !== 'undefined' &&
    typeof devices?.getUserMedia === 'function'
  )
}

/** Why recording didn't start, in words for the user. */
export function recordingError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Codehop can’t use the microphone. Allow it in your browser’s site settings.'
  }
  if (name === 'NotFoundError') return 'No microphone was found.'
  return 'The recording couldn’t be started.'
}

/** The waveform: the loudest moment of each stretch, relative to the loudest of all. */
export function toPeaks(levels: readonly number[]): string {
  const top = levels.reduce((a, b) => Math.max(a, b), 0)
  if (top === 0) return ''
  let out = ''
  for (let i = 0; i < VOICE_LIMITS.peaks; i++) {
    const from = Math.floor((i * levels.length) / VOICE_LIMITS.peaks)
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / VOICE_LIMITS.peaks))
    out += Math.round((Math.max(...levels.slice(from, to)) / top) * 15).toString(16)
  }
  return out
}

export interface VoiceRecording {
  file: File
  voice: VoiceInfo
}

export interface ActiveRecording {
  /** How long it is so far; stands still once the time limit is reached. */
  elapsedMs: () => number
  /** Loudness so far (0 to 1), ten a second. */
  levels: () => readonly number[]
  /** Ends it. Null if there was nothing worth sending. */
  finish: () => Promise<VoiceRecording | null>
  cancel: () => void
}

const two = (n: number): string => String(n).padStart(2, '0')

function fileName(type: string): string {
  const d = new Date()
  const date = `${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  const time = `${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
  return `Voice message ${date} ${time}.${EXTENSIONS[type] ?? 'webm'}`
}

/** Loudness of `stream` now (0 to 1), or null where it can't be measured. */
function meterOf(stream: MediaStream): { level: () => number; close: () => void } | null {
  try {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    context.createMediaStreamSource(stream).connect(analyser)
    const wave = new Uint8Array(analyser.fftSize)
    return {
      level: () => {
        analyser.getByteTimeDomainData(wave)
        return wave.reduce((peak, v) => Math.max(peak, Math.abs(v - 128) / 128), 0)
      },
      close: () => {
        context.close().catch(() => undefined)
      },
    }
  } catch {
    // No waveform then; the recording is what matters.
    return null
  }
}

/** Asks for the microphone and starts recording. Rejects when it isn't allowed or there is none. */
export async function startRecording(): Promise<ActiveRecording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const meter = meterOf(stream)
  /** Also turns off the browser's "using your microphone" sign. */
  const release = () => {
    for (const track of stream.getTracks()) track.stop()
    meter?.close()
  }

  try {
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    const recorder = new MediaRecorder(stream, {
      audioBitsPerSecond: BITS_PER_SECOND,
      ...(mimeType !== undefined ? { mimeType } : {}),
    })
    const chunks: Blob[] = []
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    })

    const levels: number[] = []
    const startedAt = performance.now()
    let endedAt: number | undefined
    const elapsedMs = () =>
      Math.min(VOICE_LIMITS.maxDurationMs, (endedAt ?? performance.now()) - startedAt)

    // Also when the browser ends it: the microphone was unplugged, or a call came in. What was
    // recorded until then can still be sent.
    const stopped = new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => {
        endedAt ??= performance.now()
        clearInterval(sampler)
        release()
        resolve()
      })
    })
    const stop = () => {
      if (recorder.state === 'inactive') return
      endedAt = performance.now()
      recorder.stop()
    }

    recorder.start()
    const sampler = setInterval(() => {
      if (meter) levels.push(meter.level())
      if (elapsedMs() >= VOICE_LIMITS.maxDurationMs) stop()
    }, SAMPLE_MS)

    return {
      elapsedMs,
      levels: () => levels,
      finish: async () => {
        stop()
        await stopped
        const durationMs = Math.round(elapsedMs())
        const bare = recorder.mimeType.split(';')[0] ?? ''
        const type = bare === '' ? 'audio/webm' : bare
        const blob = new Blob(chunks, { type })
        if (blob.size === 0 || durationMs < MIN_DURATION_MS) return null
        return {
          file: new File([blob], fileName(type), { type }),
          voice: { durationMs, peaks: toPeaks(levels) },
        }
      },
      cancel: stop,
    }
  } catch (err) {
    release()
    throw err
  }
}
