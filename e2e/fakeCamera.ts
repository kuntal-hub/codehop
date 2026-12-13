import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'

/** Chromium reads its fake camera from this file when a page opens the camera. */
export const FAKE_CAMERA_FILE = join(tmpdir(), 'codeshare-e2e-camera.y4m')

const W = 640
const H = 480

/** Writes a Y4M video (a few identical frames) showing a QR code of `text`. */
export function writeQrVideo(text: string): void {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const size = qr.modules.size
  const scale = Math.floor(Math.min(W, H) / (size + 8))
  const left = Math.floor((W - size * scale) / 2)
  const top = Math.floor((H - size * scale) / 2)

  const luma = Buffer.alloc(W * H, 235) // white
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!qr.modules.get(y, x)) continue
      for (let dy = 0; dy < scale; dy++) {
        const row = (top + y * scale + dy) * W + left + x * scale
        luma.fill(16, row, row + scale) // black
      }
    }
  }
  const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128) // no colour
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma])
  const header = Buffer.from(`YUV4MPEG2 W${String(W)} H${String(H)} F10:1 Ip A1:1 C420jpeg\n`)
  writeFileSync(FAKE_CAMERA_FILE, Buffer.concat([header, ...Array<Buffer>(5).fill(frame)]))
}
