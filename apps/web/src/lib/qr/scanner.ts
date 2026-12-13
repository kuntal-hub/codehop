/*
 * Reads QR codes from the camera (§5). Uses the browser's BarcodeDetector where it has one (e.g.
 * Android Chrome) and jsQR otherwise (desktop Chrome on Windows/Linux, Firefox, iOS Safari).
 * Both run entirely in the page: nothing is sent anywhere.
 */

export type ScanErrorReason = 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'failed'

export class ScanError extends Error {
  constructor(readonly reason: ScanErrorReason) {
    super(reason)
  }
}

export const SCAN_ERROR_TEXT: Record<ScanErrorReason, string> = {
  insecure: 'The camera only works on a secure (https://) page.',
  unsupported: 'This browser can’t use the camera. Type the code instead.',
  denied: 'Camera access was blocked. Allow it in your browser’s site settings, then try again.',
  no_camera: 'No camera was found on this device.',
  failed: 'The camera couldn’t be started. Try again, or type the code instead.',
}

/** Minimal typing for the BarcodeDetector API (not in TypeScript's DOM library). */
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>
}
interface BarcodeDetectorClass {
  new (opts: { formats: string[] }): BarcodeDetectorLike
  getSupportedFormats(): Promise<string[]>
}

type Decoder = (video: HTMLVideoElement) => Promise<string | null>

async function nativeDecoder(): Promise<Decoder | null> {
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector
  if (!Detector) return null
  try {
    if (!(await Detector.getSupportedFormats()).includes('qr_code')) return null
    const detector = new Detector({ formats: ['qr_code'] })
    return async (video) => (await detector.detect(video))[0]?.rawValue ?? null
  } catch {
    return null
  }
}

/** Longest side of the frame handed to jsQR: plenty for a QR on screen, and fast. */
const MAX_FRAME = 640

async function jsQrDecoder(): Promise<Decoder> {
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return (video) => {
    const w = video.videoWidth
    const h = video.videoHeight
    if (!ctx || w === 0 || h === 0) return Promise.resolve(null)
    const scale = Math.min(1, MAX_FRAME / Math.max(w, h))
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })
    return Promise.resolve(found?.data ?? null)
  }
}

async function openCamera(): Promise<MediaStream> {
  if (!window.isSecureContext) throw new ScanError('insecure')
  // Undefined on insecure pages and in some in-app browsers, whatever the DOM types say.
  const devices = navigator.mediaDevices as MediaDevices | undefined
  if (typeof devices?.getUserMedia !== 'function') throw new ScanError('unsupported')
  try {
    return await devices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    })
  } catch (err) {
    const name = err instanceof DOMException ? err.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new ScanError('denied')
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      throw new ScanError('no_camera')
    }
    throw new ScanError('failed')
  }
}

export interface Scanner {
  stop(): void
}

/**
 * Shows the camera in `video` and calls `onText` with every QR code read (about 6 times a
 * second) until `stop()`.
 */
export async function startScanner(
  video: HTMLVideoElement,
  onText: (text: string) => void,
): Promise<Scanner> {
  const stream = await openCamera()
  const state = { stopped: false }
  // A call, so the check isn't narrowed away across the `await` below.
  const isStopped = () => state.stopped
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    state.stopped = true
    if (timer) clearTimeout(timer)
    for (const track of stream.getTracks()) track.stop()
    video.srcObject = null
  }
  try {
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    await video.play()
  } catch {
    stop()
    throw new ScanError('failed')
  }
  const decode = (await nativeDecoder()) ?? (await jsQrDecoder())

  const tick = async () => {
    if (isStopped()) return
    try {
      const text = await decode(video)
      if (text !== null && !isStopped()) onText(text)
    } catch {
      // A frame that can't be read: try the next one.
    }
    if (!isStopped()) timer = setTimeout(() => void tick(), 150)
  }
  void tick()
  return { stop }
}
