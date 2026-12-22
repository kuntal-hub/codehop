import type { ChatMessage, ClientMessage, ClientMessageOf, FileSignal } from '@codehop/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import { DEFAULT_CHAT_FILE_PREFS, useChatFilePrefs } from '@/store/chatFilePrefs'
import { useFileTransfers } from '@/store/fileTransfers'
import { encodeHeader } from './chunks'
import {
  decryptChunk,
  deriveTransferKey,
  encryptChunk,
  exportPublicKey,
  generateKeyPair,
} from './e2eCrypto'
import { sha256Hex } from './fileHash'
import type { DirectEvents, DirectTransport } from './peer'
import type { RelayEvents, RelayTransport } from './relayClient'
import {
  abortTransfers,
  cancelDownload,
  fileRequestRefused,
  fileUnavailable,
  heldFileIds,
  holdFile,
  loadMedia,
  onFileCancel,
  onFileDone,
  onFileRequest,
  onFileSignal,
  onRelayTicket,
  releaseAllFiles,
  releaseFile,
  setSaveFile,
  setTransportFactory,
  startDownload,
} from './transfers'

/*
 * The transfer engine, one page at a time: the tests play the other page (and the server) through
 * fake transports and a captured control socket.
 */

const h = vi.hoisted(() => ({ sent: [] as ClientMessage[] }))
vi.mock('../connection', () => ({
  control: {
    send: (m: ClientMessage) => {
      h.sent.push(m)
      return true
    },
  },
}))
vi.mock('../config', () => ({ STUN_URLS: [], RELAY_URL: 'ws://localhost/relay' }))

class FakeDirect implements DirectTransport {
  signals: FileSignal[] = []
  sent: (string | ArrayBuffer)[] = []
  closed = false
  constructor(
    readonly initiator: boolean,
    readonly events: DirectEvents,
  ) {}
  signal(s: FileSignal): void {
    this.signals.push(s)
  }
  send(data: string | ArrayBuffer): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'))
    this.sent.push(data)
    return Promise.resolve()
  }
  close(): void {
    this.closed = true
  }
}

class FakeRelay implements RelayTransport {
  sent: ArrayBuffer[] = []
  closed = false
  constructor(
    readonly ticket: string,
    readonly events: RelayEvents,
  ) {}
  send(data: ArrayBuffer): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'))
    this.sent.push(data)
    return Promise.resolve()
  }
  close(): void {
    this.closed = true
  }
}

let directs: FakeDirect[] = []
let relays: FakeRelay[] = []
let saved: { bytes: Uint8Array; name: string }[] = []
let storage = new Map<string, string>()

const CHUNK = 16 * 1024
const BYTES = new Uint8Array(40_000).map((_, i) => (i * 7) % 251)
const INTACT = 'Download failed: the file didn’t arrive intact.'

async function fileMessage(
  id: string,
  bytes: Uint8Array<ArrayBuffer> = BYTES,
): Promise<ChatMessage> {
  return {
    id,
    authorId: 'aaaaaaaaaaaaaaaa',
    authorName: 'Ana',
    text: '',
    createdAt: 0,
    version: 1,
    file: {
      name: `${id}.bin`,
      size: bytes.byteLength,
      type: '',
      sha256: await sha256Hex(bytes.buffer),
    },
    fileAvailable: true,
  }
}

async function addCards(...ids: string[]): Promise<void> {
  const messages = await Promise.all(ids.map((id) => fileMessage(id)))
  useChat.setState({ messages })
}

function chunksOf(bytes: Uint8Array): ArrayBuffer[] {
  const out: ArrayBuffer[] = []
  for (let i = 0; i < bytes.byteLength; i += CHUNK) out.push(bytes.slice(i, i + CHUNK).buffer)
  return out
}

function sentOf<T extends ClientMessage['type']>(type: T): ClientMessageOf<T>[] {
  return h.sent.filter((m): m is ClientMessageOf<T> => m.type === type)
}

function transferOf(messageId: string): string {
  const req = sentOf('file:request').find((m) => m.messageId === messageId)
  if (!req) throw new Error(`no file:request for ${messageId}`)
  return req.transferId
}

const download = (id: string) => useFileTransfers.getState().downloads[id]

/** The holder's page answers a download: its offer arrives, then the data channel opens. */
function openDirect(transferId: string): FakeDirect {
  onFileSignal({ type: 'file:signal', transferId, signal: { kind: 'offer', sdp: 'v=0' } })
  const direct = directs.at(-1)!
  expect(direct.initiator).toBe(false)
  direct.events.onOpen()
  return direct
}

async function headerFor(id: string): Promise<string> {
  const m = await fileMessage(id)
  return encodeHeader({ messageId: id, size: m.file!.size, sha256: m.file!.sha256 })
}

beforeEach(() => {
  h.sent.length = 0
  directs = []
  relays = []
  saved = []
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  setTransportFactory({
    direct: (initiator, events) => {
      const t = new FakeDirect(initiator, events)
      directs.push(t)
      return t
    },
    relay: (ticket, events) => {
      const t = new FakeRelay(ticket, events)
      relays.push(t)
      return t
    },
  })
  setSaveFile(async (blob, name) => {
    saved.push({ bytes: new Uint8Array(await blob.arrayBuffer()), name })
  })
})

afterEach(() => {
  abortTransfers()
  releaseAllFiles()
  setTransportFactory(null)
  setSaveFile(null)
  useFileTransfers.setState({ downloads: {}, uploads: {} })
  useChat.setState({ messages: [] })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('pictures shown in the chat', () => {
  const shown = (id: string) => useFileTransfers.getState().media[id]

  async function addPictures(...ids: string[]): Promise<void> {
    const messages = await Promise.all(ids.map((id) => fileMessage(id)))
    useChat.setState({
      messages: messages.map((m) => ({
        ...m,
        file: { ...m.file!, name: `${m.id}.png`, type: 'image/png' },
      })),
    })
  }

  async function arrive(id: string): Promise<void> {
    const direct = openDirect(transferOf(id))
    direct.events.onMessage(await headerFor(id))
    for (const c of chunksOf(BYTES)) direct.events.onMessage(c)
  }

  afterEach(() => {
    useChatFilePrefs.setState(DEFAULT_CHAT_FILE_PREFS)
  })

  it('loads one without saving it; Download then saves it without another transfer', async () => {
    await addPictures('m1')
    loadMedia('m1', true)
    await arrive('m1')
    await vi.waitFor(() => expect(shown('m1')).toMatch(/^blob:/))
    expect(download('m1')).toBeUndefined()
    expect(saved).toEqual([])

    startDownload('m1')
    await vi.waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toEqual({ bytes: BYTES, name: 'm1.png' })
    expect(download('m1')?.status).toBe('done')
    expect(sentOf('file:request')).toHaveLength(1)
  })

  it('Download while it is loading saves it too', async () => {
    await addPictures('m1')
    loadMedia('m1', true)
    startDownload('m1')
    await arrive('m1')
    await vi.waitFor(() => expect(saved).toHaveLength(1))
    expect(shown('m1')).toBeDefined()
    expect(sentOf('file:request')).toHaveLength(1)
  })

  it('what the user downloads goes ahead of what is only shown', async () => {
    await addPictures('m1', 'm2', 'm3', 'm4', 'm5')
    for (const id of ['m1', 'm2', 'm3', 'm4']) loadMedia(id, true)
    startDownload('m5')
    onFileCancel({ type: 'file:cancel', transferId: transferOf('m1'), reason: 'failed' })
    expect(sentOf('file:request').map((m) => m.messageId)).toEqual(['m1', 'm2', 'm3', 'm5'])
  })

  it('only files that can be shown are loaded', async () => {
    await addCards('m1')
    loadMedia('m1')
    expect(sentOf('file:request')).toEqual([])
  })

  it('stopped by the user, it loads again only when they ask', async () => {
    await addPictures('m1')
    loadMedia('m1', true)
    cancelDownload('m1')
    loadMedia('m1', true)
    expect(sentOf('file:request')).toHaveLength(1)
    loadMedia('m1')
    expect(sentOf('file:request')).toHaveLength(2)
  })

  it('a dropped connection leaves it ready to load again, not failed', async () => {
    await addPictures('m1', 'm2')
    loadMedia('m1', true)
    startDownload('m2')
    abortTransfers()
    expect(download('m1')).toBeUndefined()
    expect(download('m2')?.status).toBe('failed')
    loadMedia('m1', true)
    expect(download('m1')?.status).toBe('waiting')
  })

  it('your own shows at once, and is gone when you stop sharing it', () => {
    holdFile('m1', new File([BYTES], 'mine.png', { type: 'image/png' }))
    holdFile('m2', new File([BYTES], 'mine.svg', { type: 'image/svg+xml' }))
    expect(shown('m1')).toMatch(/^blob:/)
    expect(shown('m2')).toBeUndefined()
    // A recording is only played in the chat because its message says it is a voice message.
    const recording = new File([BYTES], 'v.webm', { type: 'audio/webm' })
    holdFile('m3', recording)
    expect(shown('m3')).toBeUndefined()
    const voice = { durationMs: 1000, peaks: '' }
    holdFile('m4', recording, { name: 'v.webm', type: 'audio/webm', voice })
    expect(shown('m4')).toMatch(/^blob:/)
    releaseFile('m1')
    expect(shown('m1')).toBeUndefined()
  })

  it('with pictures turned off, a download is only saved', async () => {
    useChatFilePrefs.setState({ showMedia: false })
    await addPictures('m1')
    startDownload('m1')
    await arrive('m1')
    await vi.waitFor(() => expect(saved).toHaveLength(1))
    expect(shown('m1')).toBeUndefined()
  })
})

describe('downloading', () => {
  it('downloads directly, checks the fingerprint, saves the file and says done', async () => {
    await addCards('m1')
    startDownload('m1')
    expect(download('m1')).toMatchObject({ status: 'waiting', received: 0, size: BYTES.byteLength })
    const transferId = transferOf('m1')

    const direct = openDirect(transferId)
    expect(download('m1')?.status).toBe('connecting')
    direct.events.onMessage(await headerFor('m1'))
    expect(download('m1')?.status).toBe('receiving')
    for (const c of chunksOf(BYTES)) direct.events.onMessage(c)

    await vi.waitFor(() => expect(download('m1')?.status).toBe('done'))
    expect(download('m1')).toMatchObject({ received: BYTES.byteLength, relayed: false })
    expect(saved).toHaveLength(1)
    expect(saved[0]?.name).toBe('m1.bin')
    expect(saved[0]?.bytes).toEqual(BYTES)
    expect(sentOf('file:done')).toEqual([{ type: 'file:done', transferId }])
    expect(direct.closed).toBe(true)
  })

  it('a file whose fingerprint doesn’t match is not saved', async () => {
    await addCards('m1')
    startDownload('m1')
    const direct = openDirect(transferOf('m1'))
    direct.events.onMessage(await headerFor('m1'))
    const wrong = BYTES.slice()
    wrong[100] = (wrong[100]! + 1) % 256
    for (const c of chunksOf(wrong)) direct.events.onMessage(c)

    await vi.waitFor(() => expect(download('m1')?.status).toBe('failed'))
    expect(download('m1')?.error).toBe(INTACT)
    expect(saved).toEqual([])
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: transferOf('m1'), reason: 'failed' },
    ])
    expect(sentOf('file:done')).toEqual([])
    expect(direct.closed).toBe(true)
  })

  it('more bytes than the card’s size fails the download', async () => {
    await addCards('m1')
    startDownload('m1')
    const direct = openDirect(transferOf('m1'))
    direct.events.onMessage(await headerFor('m1'))
    const chunks = chunksOf(BYTES)
    for (const c of chunks.slice(0, -1)) direct.events.onMessage(c)
    // The last chunk, one byte too long.
    const last = new Uint8Array(chunks.at(-1)!.byteLength + 1)
    direct.events.onMessage(last.buffer)

    await vi.waitFor(() => expect(download('m1')?.status).toBe('failed'))
    expect(download('m1')?.error).toBe(INTACT)
    expect(saved).toEqual([])
  })

  it('a header that doesn’t match the card fails the download', async () => {
    await addCards('m1')
    startDownload('m1')
    const direct = openDirect(transferOf('m1'))
    const m = await fileMessage('m1')
    // The peer claims a bigger file than the card says.
    direct.events.onMessage(
      encodeHeader({ messageId: 'm1', size: m.file!.size + 10, sha256: m.file!.sha256 }),
    )

    await vi.waitFor(() => expect(download('m1')?.status).toBe('failed'))
    expect(download('m1')?.error).toBe(INTACT)
    expect(direct.closed).toBe(true)
  })

  it('a download that doesn’t open in 10 s switches to the relay and starts over', async () => {
    vi.useFakeTimers()
    await addCards('m1')
    startDownload('m1')
    const transferId = transferOf('m1')
    onFileSignal({ type: 'file:signal', transferId, signal: { kind: 'offer', sdp: 'v=0' } })
    const direct = directs[0]!
    vi.advanceTimersByTime(9_999)
    expect(sentOf('file:relay')).toEqual([])

    vi.advanceTimersByTime(1)
    await vi.waitFor(() =>
      expect(sentOf('file:relay')).toEqual([{ type: 'file:relay', transferId }]),
    )
    expect(direct.closed).toBe(true)
    expect(download('m1')).toMatchObject({ status: 'connecting', relayed: true, received: 0 })
    const keys = sentOf('file:signal').filter((m) => m.signal.kind === 'key')
    expect(keys).toHaveLength(1)
  })

  it('a direct failure mid-file switches to the relay, and the file arrives encrypted', async () => {
    await addCards('m1')
    startDownload('m1')
    const transferId = transferOf('m1')
    const direct = openDirect(transferId)
    direct.events.onMessage(await headerFor('m1'))
    direct.events.onMessage(chunksOf(BYTES)[0]!)
    expect(download('m1')?.received).toBe(CHUNK)

    direct.events.onClose()
    await vi.waitFor(() => expect(sentOf('file:relay')).toHaveLength(1))
    expect(download('m1')).toMatchObject({ status: 'connecting', relayed: true, received: 0 })

    // Play the holder: exchange keys, get the ticket, send the file again, encrypted.
    const theirKey = sentOf('file:signal').find((m) => m.signal.kind === 'key')!.signal
    if (theirKey.kind !== 'key') throw new Error('unreachable')
    const holderKeys = await generateKeyPair()
    onFileSignal({
      type: 'file:signal',
      transferId,
      signal: { kind: 'key', publicKey: await exportPublicKey(holderKeys.publicKey) },
    })
    onRelayTicket({ type: 'file:relay-ticket', transferId, ticket: 'r'.repeat(32) })
    await vi.waitFor(() => expect(relays).toHaveLength(1))
    const relay = relays[0]!
    expect(relay.ticket).toBe('r'.repeat(32))
    relay.events.onOpen()

    const key = await deriveTransferKey(holderKeys, theirKey.publicKey, transferId)
    const header = new TextEncoder().encode(await headerFor('m1'))
    relay.events.onMessage(await encryptChunk(key, 0, header.buffer))
    let counter = 1
    for (const c of chunksOf(BYTES)) relay.events.onMessage(await encryptChunk(key, counter++, c))

    await vi.waitFor(() => expect(download('m1')?.status).toBe('done'))
    expect(saved[0]?.bytes).toEqual(BYTES)
    expect(sentOf('file:done')).toEqual([{ type: 'file:done', transferId }])
    expect(relay.closed).toBe(true)
  })

  it('a relay that closes early fails the download; Retry is a new transfer', async () => {
    storage.set('cs.test.forceRelay', '1')
    await addCards('m1')
    startDownload('m1')
    const first = transferOf('m1')
    const holderKeys = await generateKeyPair()
    onFileSignal({
      type: 'file:signal',
      transferId: first,
      signal: { kind: 'key', publicKey: await exportPublicKey(holderKeys.publicKey) },
    })
    onRelayTicket({ type: 'file:relay-ticket', transferId: first, ticket: 't'.repeat(32) })
    await vi.waitFor(() => expect(relays).toHaveLength(1))
    relays[0]!.events.onOpen()
    relays[0]!.events.onClose(1013)

    await vi.waitFor(() => expect(download('m1')?.status).toBe('failed'))
    expect(download('m1')?.error).toBeTruthy()
    expect(sentOf('file:relay')).toHaveLength(1)

    startDownload('m1')
    expect(download('m1')).toMatchObject({ status: 'waiting', relayed: false })
    const requests = sentOf('file:request')
    expect(requests).toHaveLength(2)
    expect(requests[1]?.transferId).not.toBe(first)
  })

  it('a relay that closes while its last frames are still being decrypted completes', async () => {
    storage.set('cs.test.forceRelay', '1')
    await addCards('m1')
    startDownload('m1')
    const transferId = transferOf('m1')
    const holderKeys = await generateKeyPair()
    onFileSignal({
      type: 'file:signal',
      transferId,
      signal: { kind: 'key', publicKey: await exportPublicKey(holderKeys.publicKey) },
    })
    onRelayTicket({ type: 'file:relay-ticket', transferId, ticket: 't'.repeat(32) })
    await vi.waitFor(() => expect(relays).toHaveLength(1))
    const theirKey = sentOf('file:signal').find((m) => m.signal.kind === 'key')!.signal
    if (theirKey.kind !== 'key') throw new Error('unreachable')
    const key = await deriveTransferKey(holderKeys, theirKey.publicKey, transferId)
    const frames = [
      await encryptChunk(key, 0, new TextEncoder().encode(await headerFor('m1')).buffer),
    ]
    for (const [i, c] of chunksOf(BYTES).entries()) frames.push(await encryptChunk(key, i + 1, c))

    const relay = relays[0]!
    relay.events.onOpen()
    // The holder sent everything and the relay closed before this page decrypted it all.
    for (const f of frames) relay.events.onMessage(f)
    relay.events.onClose(1000)

    await vi.waitFor(() => expect(download('m1')?.status).toBe('done'))
    expect(saved[0]?.bytes).toEqual(BYTES)
  })

  it('a finished download says done before its slot goes to a queued one', async () => {
    await addCards('a', 'b', 'c', 'd')
    for (const id of ['a', 'b', 'c', 'd']) startDownload(id)
    const direct = openDirect(transferOf('a'))
    direct.events.onMessage(await headerFor('a'))
    for (const c of chunksOf(BYTES)) direct.events.onMessage(c)

    await vi.waitFor(() => expect(download('a')?.status).toBe('done'))
    const done = h.sent.findIndex((m) => m.type === 'file:done')
    const fourth = h.sent.findIndex((m) => m.type === 'file:request' && m.messageId === 'd')
    expect(done).toBeGreaterThanOrEqual(0)
    expect(fourth).toBeGreaterThan(done)
  })

  it('a request the server refuses fails the oldest download not answered yet', async () => {
    await addCards('a', 'b', 'c')
    for (const id of ['a', 'b', 'c']) startDownload(id)
    onFileSignal({
      type: 'file:signal',
      transferId: transferOf('a'),
      signal: { kind: 'offer', sdp: 'v=0' },
    })

    fileRequestRefused()
    expect(download('a')?.status).toBe('connecting')
    expect(download('b')).toMatchObject({ status: 'failed', error: 'Download failed. Try again.' })
    expect(download('c')?.status).toBe('waiting')
    // The refusal names no transfer, so this may be the wrong download: cancelling it frees the
    // server's slot and the holder's (the server ignores a cancel for a transfer it never had).
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: transferOf('b'), reason: 'failed' },
    ])

    fileRequestRefused()
    expect(download('c')?.status).toBe('failed')
    expect(sentOf('file:cancel')).toHaveLength(2)
    fileRequestRefused()
    expect(download('a')?.status).toBe('connecting')
    expect(sentOf('file:cancel')).toHaveLength(2)
  })

  it('a refusal never fails a download whose file is already unavailable', async () => {
    await addCards('a', 'b')
    startDownload('a')
    startDownload('b')
    // A's holder left: the card says so, though the download hasn't been told yet.
    useChat.setState((s) => ({
      messages: s.messages.map((m) => (m.id === 'a' ? { ...m, fileAvailable: false } : m)),
    }))

    fileRequestRefused()

    expect(download('a')?.status).toBe('waiting')
    expect(download('b')).toMatchObject({ status: 'failed' })
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: transferOf('b'), reason: 'failed' },
    ])
  })

  it('file:cancel from the holder fails the download; releaseFile aborts its uploads', async () => {
    await addCards('m1', 'm2')
    startDownload('m1')
    onFileCancel({ type: 'file:cancel', transferId: transferOf('m1'), reason: 'cancelled' })
    expect(download('m1')?.status).toBe('failed')
    expect(download('m1')?.error).toBeTruthy()
    expect(sentOf('file:cancel')).toEqual([])

    // This page as the holder of m2: two downloads of it are running.
    holdFile('m2', new File([BYTES], 'm2.bin'))
    onFileRequest({ type: 'file:request', messageId: 'm2', transferId: 'T1' })
    onFileRequest({ type: 'file:request', messageId: 'm2', transferId: 'T2' })
    expect(useFileTransfers.getState().uploads.m2).toBe(2)
    releaseFile('m2')
    expect(heldFileIds()).toEqual([])
    expect(directs.every((d) => d.closed)).toBe(true)
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: 'T1', reason: 'cancelled' },
      { type: 'file:cancel', transferId: 'T2', reason: 'cancelled' },
    ])
    expect(useFileTransfers.getState().uploads.m2 ?? 0).toBe(0)
  })

  it('a requester never has more than 3 downloads running', async () => {
    await addCards('a', 'b', 'c', 'd')
    for (const id of ['a', 'b', 'c', 'd']) startDownload(id)
    expect(sentOf('file:request').map((m) => m.messageId)).toEqual(['a', 'b', 'c'])
    expect(download('d')?.status).toBe('waiting')

    // Starting the same download again changes nothing.
    startDownload('a')
    expect(sentOf('file:request')).toHaveLength(3)

    cancelDownload('b')
    expect(download('b')).toBeUndefined()
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: transferOf('b'), reason: 'cancelled' },
    ])
    expect(sentOf('file:request').map((m) => m.messageId)).toEqual(['a', 'b', 'c', 'd'])
    expect(download('d')?.status).toBe('waiting')
  })

  it('forceRelay skips the direct attempt', async () => {
    storage.set('cs.test.forceRelay', '1')
    await addCards('m1')
    startDownload('m1')
    const transferId = transferOf('m1')
    // The holder still tries directly; this page goes to the relay at once.
    onFileSignal({ type: 'file:signal', transferId, signal: { kind: 'offer', sdp: 'v=0' } })
    await vi.waitFor(() =>
      expect(sentOf('file:relay')).toEqual([{ type: 'file:relay', transferId }]),
    )
    expect(directs).toEqual([])
    expect(download('m1')).toMatchObject({ status: 'connecting', relayed: true })
  })

  it('a file that stops being available ends its downloads, even one still queued here', async () => {
    await addCards('a', 'b', 'c', 'd')
    for (const id of ['a', 'b', 'c', 'd']) startDownload(id)
    fileUnavailable('d')
    expect(download('d')?.status).toBe('failed')
    onFileCancel({ type: 'file:cancel', transferId: transferOf('a'), reason: 'gone' })
    expect(download('a')?.status).toBe('failed')
    // Neither was asked for again, and an unavailable file can't be started.
    expect(sentOf('file:request').map((m) => m.messageId)).toEqual(['a', 'b', 'c'])
    useChat.setState((s) => ({
      messages: s.messages.map((m) => (m.id === 'a' ? { ...m, fileAvailable: false } : m)),
    }))
    startDownload('a')
    expect(download('a')?.status).toBe('failed')
    expect(sentOf('file:request')).toHaveLength(3)
  })
})

describe('serving a file', () => {
  it('the holder serves at most 4 at once and starts the 5th when one ends', async () => {
    await addCards('m1')
    holdFile('m1', new File([BYTES], 'm1.bin'))
    for (let i = 1; i <= 5; i++) {
      onFileRequest({ type: 'file:request', messageId: 'm1', transferId: `T${i}` })
    }
    expect(directs).toHaveLength(4)
    expect(directs.every((d) => d.initiator)).toBe(true)
    expect(useFileTransfers.getState().uploads.m1).toBe(4)

    onFileDone({ type: 'file:done', transferId: 'T2' })
    expect(directs[1]?.closed).toBe(true)
    expect(directs).toHaveLength(5)
    expect(useFileTransfers.getState().uploads.m1).toBe(4)

    // A queued request the server gives up on just leaves the queue.
    onFileRequest({ type: 'file:request', messageId: 'm1', transferId: 'T6' })
    onFileCancel({ type: 'file:cancel', transferId: 'T6', reason: 'failed' })
    onFileCancel({ type: 'file:cancel', transferId: 'T1', reason: 'gone' })
    expect(directs).toHaveLength(5)
    expect(useFileTransfers.getState().uploads.m1).toBe(3)
  })

  it('sends its offer, then the header and the chunks over the data channel', async () => {
    await addCards('m1')
    holdFile('m1', new File([BYTES], 'm1.bin'))
    onFileRequest({ type: 'file:request', messageId: 'm1', transferId: 'T1' })
    const direct = directs[0]!
    direct.events.onSignal({ kind: 'offer', sdp: 'v=0' })
    expect(sentOf('file:signal')).toEqual([
      { type: 'file:signal', transferId: 'T1', signal: { kind: 'offer', sdp: 'v=0' } },
    ])
    onFileSignal({ type: 'file:signal', transferId: 'T1', signal: { kind: 'answer', sdp: 'v=1' } })
    expect(direct.signals).toEqual([{ kind: 'answer', sdp: 'v=1' }])

    direct.events.onOpen()
    await vi.waitFor(() => expect(direct.sent).toHaveLength(1 + chunksOf(BYTES).length))
    expect(direct.sent[0]).toBe(await headerFor('m1'))
    const body = new Uint8Array(await new Blob(direct.sent.slice(1)).arrayBuffer())
    expect(body).toEqual(BYTES)
    // The upload runs until the downloader says it is done.
    expect(useFileTransfers.getState().uploads.m1).toBe(1)
    onFileDone({ type: 'file:done', transferId: 'T1' })
    expect(useFileTransfers.getState().uploads.m1 ?? 0).toBe(0)
  })

  it('switches to the relay when the downloader sends its key, and encrypts every frame', async () => {
    await addCards('m1')
    holdFile('m1', new File([BYTES], 'm1.bin'))
    onFileRequest({ type: 'file:request', messageId: 'm1', transferId: 'T1' })
    const direct = directs[0]!

    const theirs = await generateKeyPair()
    onFileSignal({
      type: 'file:signal',
      transferId: 'T1',
      signal: { kind: 'key', publicKey: await exportPublicKey(theirs.publicKey) },
    })
    await vi.waitFor(() =>
      expect(sentOf('file:relay')).toEqual([{ type: 'file:relay', transferId: 'T1' }]),
    )
    expect(direct.closed).toBe(true)
    const mine = sentOf('file:signal').find((m) => m.signal.kind === 'key')!.signal
    if (mine.kind !== 'key') throw new Error('unreachable')

    onRelayTicket({ type: 'file:relay-ticket', transferId: 'T1', ticket: 'h'.repeat(32) })
    await vi.waitFor(() => expect(relays).toHaveLength(1))
    relays[0]!.events.onOpen()
    await vi.waitFor(() => expect(relays[0]!.sent).toHaveLength(1 + chunksOf(BYTES).length))

    const key = await deriveTransferKey(theirs, mine.publicKey, 'T1')
    const frames = await Promise.all(relays[0]!.sent.map((f, i) => decryptChunk(key, i, f)))
    expect(new TextDecoder().decode(frames[0])).toBe(await headerFor('m1'))
    expect(new Uint8Array(await new Blob(frames.slice(1)).arrayBuffer())).toEqual(BYTES)
  })

  it('forceRelay skips the direct attempt', async () => {
    storage.set('cs.test.forceRelay', '1')
    await addCards('m1')
    holdFile('m1', new File([BYTES], 'm1.bin'))
    onFileRequest({ type: 'file:request', messageId: 'm1', transferId: 'T1' })
    await vi.waitFor(() =>
      expect(sentOf('file:relay')).toEqual([{ type: 'file:relay', transferId: 'T1' }]),
    )
    expect(directs).toEqual([])
    expect(sentOf('file:signal').map((m) => m.signal.kind)).toEqual(['key'])
  })

  it('losing the control connection ends every transfer', async () => {
    await addCards('m1', 'm2')
    holdFile('m1', new File([BYTES], 'm1.bin'))
    onFileRequest({ type: 'file:request', messageId: 'm1', transferId: 'T1' })
    startDownload('m2')
    abortTransfers()
    expect(directs[0]?.closed).toBe(true)
    expect(useFileTransfers.getState().uploads.m1 ?? 0).toBe(0)
    expect(download('m2')?.status).toBe('failed')
    // The file itself is still held: it can be claimed again after reconnecting.
    expect(heldFileIds()).toEqual(['m1'])
  })

  it('refuses a request for a file it doesn’t hold', () => {
    onFileRequest({ type: 'file:request', messageId: 'm9', transferId: 'T1' })
    expect(sentOf('file:cancel')).toEqual([
      { type: 'file:cancel', transferId: 'T1', reason: 'failed' },
    ])
    expect(directs).toEqual([])
  })
})
