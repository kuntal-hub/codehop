import { FILE_LIMITS, LIMITS } from '@codehop/shared'

/** First frame of a transfer: which file is coming, how big, and its fingerprint. */
export interface Header {
  messageId: string
  size: number
  sha256: string
}

export function encodeHeader(h: Header): string {
  return JSON.stringify({ messageId: h.messageId, size: h.size, sha256: h.sha256 })
}

export function decodeHeader(s: string): Header | null {
  let raw: unknown
  try {
    raw = JSON.parse(s)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const { messageId, size, sha256 } = raw as Record<string, unknown>
  if (typeof messageId !== 'string' || messageId === '') return null
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > LIMITS.maxFileBytes
  )
    return null
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null
  return { messageId, size, sha256 }
}

/** Reads a file one chunk at a time, so a big file is never held in memory twice. */
export async function* sliceChunks(
  file: Blob,
  chunkBytes: number = FILE_LIMITS.chunkBytes,
): AsyncGenerator<ArrayBuffer> {
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
    throw new Error('Chunk size must be a positive integer.')
  }
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    yield await file.slice(offset, offset + chunkBytes).arrayBuffer()
  }
}

/** Collects incoming chunks; refuses to take more than the declared size. */
export class Reassembler {
  private readonly parts: ArrayBuffer[] = []
  private total = 0

  constructor(private readonly expectedSize: number) {
    if (!Number.isSafeInteger(expectedSize) || expectedSize < 0) {
      throw new Error('Expected size must be a non-negative integer.')
    }
  }

  push(chunk: ArrayBuffer): void {
    if (chunk.byteLength === 0) throw new Error('Received an empty chunk.')
    if (this.total + chunk.byteLength > this.expectedSize) {
      throw new Error('Received more data than the file declared.')
    }
    this.parts.push(chunk)
    this.total += chunk.byteLength
  }

  get received(): number {
    return this.total
  }

  get complete(): boolean {
    return this.total === this.expectedSize
  }

  /** Hands the collected bytes over as one Blob (once: the chunks are let go, to save memory). */
  blob(): Blob {
    const blob = new Blob(this.parts)
    this.parts.length = 0
    return blob
  }
}
