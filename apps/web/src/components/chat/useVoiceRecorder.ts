import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { canShareNow, shareFiles } from '@/lib/chat/chatActions'
import { recordingError, startRecording, type ActiveRecording } from '@/lib/chat/voice'
import { pausePlayback } from '@/lib/chat/voicePlayback'

/** Recording a voice message in the message box: start, then send it or throw it away. */
export function useVoiceRecorder() {
  const [recording, setRecording] = useState<ActiveRecording | null>(null)
  const current = useRef<ActiveRecording | null>(null)
  const mounted = useRef(false)
  /** Waiting for the microphone, or for the end of a recording. */
  const busy = useRef(false)

  // The microphone never stays on after the message box is gone.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      current.current?.cancel()
      current.current = null
    }
  }, [])

  const show = (next: ActiveRecording | null) => {
    current.current = next
    if (mounted.current) setRecording(next)
  }

  async function start() {
    if (busy.current || current.current || !canShareNow()) return
    busy.current = true
    pausePlayback()
    try {
      const started = await startRecording()
      if (mounted.current) show(started)
      else started.cancel()
    } catch (err) {
      toast.error(recordingError(err))
    } finally {
      busy.current = false
    }
  }

  async function send() {
    const active = current.current
    // Offline it stays here, to be sent once reconnected.
    if (busy.current || !active || !canShareNow()) return
    busy.current = true
    try {
      const result = await active.finish()
      show(null)
      if (result) await shareFiles([result.file], result.voice)
      else toast.info('That recording was too short to send.')
    } finally {
      busy.current = false
    }
  }

  return {
    recording,
    start: () => void start(),
    send: () => void send(),
    cancel: () => {
      if (busy.current) return
      current.current?.cancel()
      show(null)
    },
  }
}
