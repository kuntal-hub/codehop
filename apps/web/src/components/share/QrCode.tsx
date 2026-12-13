import { useEffect, useState } from 'react'

/** Quiet zone around the code, in modules (the QR spec asks for 4). */
const MARGIN = 4

/** One SVG path drawing every dark module of the QR code for `text`. */
async function qrPath(text: string): Promise<{ size: number; d: string }> {
  const { create } = await import('qrcode')
  const { modules } = create(text, { errorCorrectionLevel: 'M' })
  const parts: string[] = []
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) {
        parts.push(`M${String(col + MARGIN)} ${String(row + MARGIN)}h1v1h-1z`)
      }
    }
  }
  return { size: modules.size + MARGIN * 2, d: parts.join('') }
}

/**
 * A QR code drawn as React SVG (no HTML strings). Always dark on white, whatever the theme:
 * scanners need the contrast.
 */
export function QrCode({ text, className }: { text: string; className?: string }) {
  const [qr, setQr] = useState<{ text: string; size: number; d: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    void qrPath(text).then((result) => {
      if (!cancelled) setQr({ text, ...result })
    })
    return () => {
      cancelled = true
    }
  }, [text])

  if (qr?.text !== text) {
    return <div className={className} aria-busy="true" />
  }
  return (
    <svg
      viewBox={`0 0 ${String(qr.size)} ${String(qr.size)}`}
      className={className}
      role="img"
      aria-label="QR code with the room link"
      data-testid="share-qr"
      shapeRendering="crispEdges"
    >
      <rect width={qr.size} height={qr.size} fill="#fff" />
      <path d={qr.d} fill="#000" />
    </svg>
  )
}
