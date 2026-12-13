import { extractRoomCode } from '@codeshare/shared'
import { useEffect, useRef, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { Dialog } from '@/components/ui/dialog'
import { SCAN_ERROR_TEXT, ScanError, startScanner, type Scanner } from '@/lib/qr/scanner'

/** Camera view that reads a room's QR code (its link, or a bare code) and hands back the code. */
export function ScanDialog({
  open,
  onOpenChange,
  onCode,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCode: (code: string) => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Scan a room’s QR code"
      description="Point the camera at the QR code in someone’s Share dialog."
      testId="scan-dialog"
    >
      {open && <Viewfinder onCode={onCode} />}
    </Dialog>
  )
}

function Viewfinder({ onCode }: { onCode: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [notARoom, setNotARoom] = useState(false)
  const [starting, setStarting] = useState(true)
  const onCodeRef = useRef(onCode)
  useEffect(() => {
    onCodeRef.current = onCode
  })

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let scanner: Scanner | null = null
    let done = false
    startScanner(video, (text) => {
      const code = extractRoomCode(text)
      if (code === null) {
        setNotARoom(true)
        return
      }
      if (done) return
      done = true
      scanner?.stop()
      onCodeRef.current(code)
    })
      .then((s) => {
        if (done) s.stop()
        else scanner = s
        setStarting(false)
      })
      .catch((err: unknown) => {
        setStarting(false)
        setError(SCAN_ERROR_TEXT[err instanceof ScanError ? err.reason : 'failed'])
      })
    return () => {
      done = true
      scanner?.stop()
    }
  }, [])

  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-square w-full overflow-hidden rounded-[3px] bg-black">
        <video ref={videoRef} className="size-full object-cover" muted playsInline />
        {starting && (
          <div className="absolute inset-0 flex items-center justify-center text-white">
            <Codicon name="loading" className="codicon-modifier-spin text-2xl!" />
          </div>
        )}
        {!starting && error === null && (
          <div
            className="pointer-events-none absolute inset-[15%] rounded-md border-2 border-white/80"
            aria-hidden
          />
        )}
      </div>
      {error !== null ? (
        <p className="text-error text-[13px]" role="alert" data-testid="scan-error">
          {error}
        </p>
      ) : (
        <p className="text-muted text-[13px]" role="status">
          {notARoom ? 'That QR code isn’t a CodeShare room. Keep looking…' : 'Looking for a code…'}
        </p>
      )}
    </div>
  )
}
