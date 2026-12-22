import { FILE_LIMITS, type ChatFile, type FileSignal, type ServerMessageOf } from '@codehop/shared'
import { ulid } from 'ulid'
import { useChat } from '@/store/chat'
import { useChatFilePrefs } from '@/store/chatFilePrefs'
import { useFileTransfers, type DownloadState } from '@/store/fileTransfers'
import { control } from '../connection'
import { local } from '../storage'
import { Reassembler, decodeHeader, encodeHeader, sliceChunks, type Header } from './chunks'
import {
  decryptChunk,
  deriveTransferKey,
  encryptChunk,
  exportPublicKey,
  generateKeyPair,
} from './e2eCrypto'
import { sha256Hex } from './fileHash'
import { previewOf } from './kinds'
import { createDirectTransport, type DirectEvents, type DirectTransport } from './peer'
import { createRelayTransport, type RelayEvents, type RelayTransport } from './relayClient'

/*
 * Moves shared files between this page and others in the room. The page that shared a file holds
 * it in memory and serves downloads of it (at most 4 at once, the rest queue); a downloader runs
 * at most 3 downloads at once. Each transfer tries a direct WebRTC data channel first and falls
 * back to the relay on Codehop's server, end-to-end encrypted, starting the file over.
 *
 * On either path the holder sends a header (which file, its size and fingerprint) and then the
 * file in chunks. The downloader trusts its own chat card, not the other page: the header must
 * match the card, the bytes must fit the card's size, and their SHA-256 must match the card's
 * before anything is saved or shown.
 *
 * A download is either saved to the device (the Download button, or the auto-download setting) or
 * only loaded, to show a picture, a video or a voice message in the chat.
 */

const INTACT_ERROR = 'Download failed: the file didn’t arrive intact.'
const DROPPED_ERROR = 'Download failed: the connection dropped.'
const OFFLINE_ERROR = 'You’re offline — files can’t be shared right now.'
const GONE_ERROR = 'This file is no longer available.'
const SAVE_ERROR = 'Download failed: the file couldn’t be saved.'
const CANCEL_ERRORS: Record<ServerMessageOf<'file:cancel'>['reason'], string> = {
  cancelled: 'The sender stopped sharing this file.',
  gone: GONE_ERROR,
  busy: 'The sender is busy. Try again in a moment.',
  failed: 'Download failed. Try again.',
}

/** Once on the relay, it must be connected within this (its tickets last as long). */
const RELAY_SETUP_MS = FILE_LIMITS.relayTicketTtlMs
/** A request nobody answers is given up a little after the server would have dropped it. */
const ANSWER_WAIT_MS = FILE_LIMITS.setupTimeoutMs + 15_000
/** How long a saved file's object URL lives (the browser has started the download by then). */
const REVOKE_URL_MS = 10_000
/** Media loads by itself until this page holds this much of it; after that, only when asked. */
const AUTO_MEDIA_BYTES = 200 * 1024 * 1024

// ---------------------------------------------------------------------------
// Seams (tests replace the transports and the save)
// ---------------------------------------------------------------------------

export interface TransportFactory {
  direct(initiator: boolean, events: DirectEvents): DirectTransport
  relay(ticket: string, events: RelayEvents): RelayTransport
}

const realTransports: TransportFactory = {
  direct: createDirectTransport,
  relay: createRelayTransport,
}
let transports = realTransports

/** Replaces WebRTC and the relay socket (tests); null restores them. */
export function setTransportFactory(f: TransportFactory | null): void {
  transports = f ?? realTransports
}

export type SaveFile = (blob: Blob, name: string) => void | Promise<void>

/** Saves through an object URL and `<a download>`, typed so that the browser never opens it. */
function saveWithLink(blob: Blob, name: string): void {
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, REVOKE_URL_MS)
}

let saveFile: SaveFile = saveWithLink

/** Replaces saving to disk (tests); null restores it. */
export function setSaveFile(f: SaveFile | null): void {
  saveFile = f ?? saveWithLink
}

/** E2E only: skip the direct attempt and use the relay at once. */
const forceRelay = (): boolean => local.get('test.forceRelay') === '1'

// ---------------------------------------------------------------------------
// One transfer, either side: the direct path and the switch to the relay
// ---------------------------------------------------------------------------

const utf8 = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer

function sendSignal(transferId: string, signal: FileSignal): void {
  control.send({ type: 'file:signal', transferId, signal })
}

abstract class Transfer {
  mode: 'direct' | 'relay' = 'direct'
  ended = false
  protected direct: DirectTransport | undefined
  protected relay: RelayTransport | undefined
  /** AES-GCM key for the relay, once both ECDH halves are known. */
  protected relayKey: CryptoKey | undefined
  /** This attempt's own ECDH key pair: made fresh for each transfer, never reused. */
  private keys: CryptoKeyPair | undefined
  private peerKey: string | undefined
  private ticket: string | undefined
  private relayOpening = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(readonly transferId: string) {}

  /** What happens on the relay socket. */
  protected abstract relayEvents(): RelayEvents
  /** The relay can't be used: the transfer is over. */
  protected abstract relayFailed(): void
  /** Called once, when this transfer leaves the direct path for the relay. */
  protected abstract startOver(): void

  protected startTimer(ms: number, fn: () => void): void {
    this.clearTimer()
    this.timer = setTimeout(fn, ms)
  }

  protected clearTimer(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  protected startDirect(initiator: boolean, events: DirectEvents): void {
    this.direct = transports.direct(initiator, events)
    this.startTimer(FILE_LIMITS.directOpenTimeoutMs, () => {
      this.toRelay()
    })
  }

  /** Leaves the direct path for the relay: sends a fresh public key and asks for tickets. */
  protected toRelay(): void {
    if (this.ended || this.mode === 'relay') return
    this.mode = 'relay'
    this.direct?.close()
    this.direct = undefined
    this.startOver()
    this.startTimer(RELAY_SETUP_MS, () => {
      this.relayFailed()
    })
    void (async () => {
      const keys = await generateKeyPair()
      const publicKey = await exportPublicKey(keys.publicKey)
      if (this.ended) return
      this.keys = keys
      sendSignal(this.transferId, { kind: 'key', publicKey })
      control.send({ type: 'file:relay', transferId: this.transferId })
      this.openRelay()
    })().catch(() => {
      this.relayFailed()
    })
  }

  /** The other side sent its key: it is going to the relay, so this side goes too. */
  protected peerKeyReceived(publicKey: string): void {
    if (this.peerKey !== undefined) return
    this.peerKey = publicKey
    this.toRelay()
    this.openRelay()
  }

  ticketReceived(ticket: string): void {
    if (this.ticket !== undefined) return
    this.ticket = ticket
    this.toRelay()
    this.openRelay()
  }

  /** Connects to the relay once both keys and the ticket are here. */
  private openRelay(): void {
    const { keys, peerKey, ticket } = this
    if (this.ended || this.relayOpening) return
    if (!keys || peerKey === undefined || ticket === undefined) return
    this.relayOpening = true
    deriveTransferKey(keys, peerKey, this.transferId)
      .then((key) => {
        if (this.ended) return
        this.relayKey = key
        this.relay = transports.relay(ticket, this.relayEvents())
      })
      .catch(() => {
        this.relayFailed()
      })
  }

  protected relayOpened(): void {
    this.clearTimer()
  }

  /** Stops everything this transfer runs. */
  close(): void {
    this.ended = true
    this.clearTimer()
    this.direct?.close()
    this.direct = undefined
    this.relay?.close()
    this.relay = undefined
  }
}

// ---------------------------------------------------------------------------
// Serving files this page shared
// ---------------------------------------------------------------------------

const held = new Map<string, File>()
/** Running uploads, by transfer id. */
const uploads = new Map<string, Upload>()
/** Requests waiting for an upload slot, oldest first. */
const uploadQueue: { transferId: string; messageId: string }[] = []

class Upload extends Transfer {
  /** Every frame of the current path has been handed to the transport. */
  private sentAll = false

  constructor(
    transferId: string,
    readonly messageId: string,
    private readonly file: File,
    private readonly header: Header,
  ) {
    super(transferId)
  }

  start(): void {
    if (forceRelay()) {
      this.toRelay()
      return
    }
    let opened = false
    this.startDirect(true, {
      onSignal: (signal) => {
        sendSignal(this.transferId, signal)
      },
      onOpen: () => {
        opened = true
        this.clearTimer()
        void this.sendAll('direct')
      },
      onMessage: () => undefined,
      onClose: () => {
        // Once open, a failure shows in the sending (or the downloader asks for the relay):
        // the downloader also closes the channel when it has everything.
        if (!opened) this.toRelay()
      },
    })
  }

  signal(signal: FileSignal): void {
    if (signal.kind === 'key') this.peerKeyReceived(signal.publicKey)
    else if (this.mode === 'direct') this.direct?.signal(signal)
  }

  protected startOver(): void {
    this.sentAll = false
  }

  protected relayEvents(): RelayEvents {
    return {
      onOpen: () => {
        this.relayOpened()
        void this.sendAll('relay')
      },
      onMessage: () => undefined,
      onClose: () => {
        if (!this.sentAll) this.relayFailed()
      },
    }
  }

  protected relayFailed(): void {
    if (this.ended) return
    control.send({ type: 'file:cancel', transferId: this.transferId, reason: 'failed' })
    endUpload(this)
  }

  /** The header, then the file chunk by chunk; on the relay each frame is encrypted. */
  private async sendAll(path: 'direct' | 'relay'): Promise<void> {
    const { direct, relay, relayKey } = this
    const stale = () => this.ended || this.mode !== path
    let counter = 0
    const send = async (data: string | ArrayBuffer): Promise<void> => {
      if (path === 'direct') {
        if (!direct) throw new Error('No data channel.')
        await direct.send(data)
        return
      }
      if (!relay || !relayKey) throw new Error('No relay.')
      const plain = typeof data === 'string' ? utf8(data) : data
      await relay.send(await encryptChunk(relayKey, counter++, plain))
    }
    try {
      await send(encodeHeader(this.header))
      for await (const chunk of sliceChunks(this.file)) {
        if (stale()) return
        await send(chunk)
      }
      if (!stale()) this.sentAll = true
    } catch {
      if (stale()) return
      if (path === 'direct') this.toRelay()
      else this.relayFailed()
    }
  }
}

function countUploads(): void {
  const counts: Record<string, number> = {}
  for (const u of uploads.values()) counts[u.messageId] = (counts[u.messageId] ?? 0) + 1
  useFileTransfers.setState({ uploads: counts })
}

function cardOf(messageId: string): ChatFile | undefined {
  const m = useChat.getState().messages.find((x) => x.id === messageId)
  return m && m.deleted !== true ? m.file : undefined
}

function startUpload(transferId: string, messageId: string): void {
  const file = held.get(messageId)
  const card = cardOf(messageId)
  if (!file || card?.size !== file.size) {
    control.send({ type: 'file:cancel', transferId, reason: 'failed' })
    return
  }
  const upload = new Upload(transferId, messageId, file, {
    messageId,
    size: card.size,
    sha256: card.sha256,
  })
  uploads.set(transferId, upload)
  countUploads()
  upload.start()
}

function endUpload(upload: Upload): void {
  upload.close()
  if (!uploads.delete(upload.transferId)) return
  while (uploads.size < FILE_LIMITS.maxUploadsPerHolder) {
    const next = uploadQueue.shift()
    if (!next) break
    startUpload(next.transferId, next.messageId)
  }
  countUploads()
}

/** Keeps a file this page shared, so others can download it while the page is open. */
export function holdFile(
  messageId: string,
  file: File,
  card: Pick<ChatFile, 'name' | 'type' | 'voice'> = file,
): void {
  held.set(messageId, file)
  keepMedia(messageId, card, file)
}

/** Stops sharing a file: drops it and cancels its uploads, running or queued. */
export function releaseFile(messageId: string): void {
  held.delete(messageId)
  dropMedia(messageId)
  for (let i = uploadQueue.length - 1; i >= 0; i--) {
    const q = uploadQueue[i]
    if (q?.messageId !== messageId) continue
    uploadQueue.splice(i, 1)
    control.send({ type: 'file:cancel', transferId: q.transferId, reason: 'cancelled' })
  }
  for (const upload of [...uploads.values()]) {
    if (upload.messageId !== messageId) continue
    control.send({ type: 'file:cancel', transferId: upload.transferId, reason: 'cancelled' })
    endUpload(upload)
  }
}

export function heldFileIds(): string[] {
  return [...held.keys()]
}

/** Lets go of everything this page shared or loaded (the room was left). */
export function releaseAllFiles(): void {
  for (const id of heldFileIds()) releaseFile(id)
  for (const id of [...media.keys()]) dropMedia(id)
  declined.clear()
}

// ---------------------------------------------------------------------------
// Media shown in the chat
// ---------------------------------------------------------------------------

/** Pictures, videos and sound this page has, by message id: its own and the ones it loaded. */
const media = new Map<string, { blob: Blob; url: string }>()
/** Media the user stopped loading: not loaded again unless they ask. */
const declined = new Set<string>()

function keepMedia(
  messageId: string,
  card: Pick<ChatFile, 'name' | 'type' | 'voice'>,
  blob: Blob,
): void {
  const preview = previewOf(card)
  if (!preview || media.has(messageId)) return
  // Shown as one of the known harmless types, whatever the sender said it is.
  const url = URL.createObjectURL(blob.slice(0, blob.size, preview.type))
  media.set(messageId, { blob, url })
  useFileTransfers.setState((s) => ({ media: { ...s.media, [messageId]: url } }))
}

function dropMedia(messageId: string): void {
  const kept = media.get(messageId)
  if (!kept) return
  media.delete(messageId)
  URL.revokeObjectURL(kept.url)
  useFileTransfers.setState((s) => {
    const { [messageId]: _gone, ...rest } = s.media
    return { media: rest }
  })
}

/** How much this page holds, or is getting, only to show it. Its own files don't count. */
function mediaBytes(): number {
  let bytes = 0
  for (const [id, m] of media) if (!held.has(id)) bytes += m.blob.size
  for (const id of [...downloads.keys(), ...downloadQueue]) {
    if (!toSave.has(id)) bytes += cardOf(id)?.size ?? 0
  }
  return bytes
}

/**
 * Loads a picture, video or voice message to show it in the chat, without saving it. `auto`: the
 * user didn't ask for this one, so it isn't done when they stopped it before, or when this page
 * already holds a lot.
 */
export function loadMedia(messageId: string, auto = false): void {
  if (media.has(messageId) || downloads.has(messageId) || downloadQueue.includes(messageId)) return
  const card = availableCard(messageId)
  if (!card || !previewOf(card)) return
  if (auto && (declined.has(messageId) || mediaBytes() + card.size > AUTO_MEDIA_BYTES)) return
  declined.delete(messageId)
  setDownload(messageId, { status: 'waiting', received: 0, size: card.size, relayed: false })
  downloadQueue.push(messageId)
  nextDownloads()
}

// ---------------------------------------------------------------------------
// Downloading
// ---------------------------------------------------------------------------

/** Requested downloads, by file message id. */
const downloads = new Map<string, Download>()
/** Downloads waiting for one of this page's slots, oldest first. */
const downloadQueue: string[] = []
/** The downloads (running or queued) that are saved to the device, not only shown. */
const toSave = new Set<string>()

function setDownload(messageId: string, state: DownloadState): void {
  useFileTransfers.setState((s) => ({ downloads: { ...s.downloads, [messageId]: state } }))
}

function patchDownload(messageId: string, patch: Partial<DownloadState>): void {
  useFileTransfers.setState((s) => {
    const current = s.downloads[messageId]
    return current ? { downloads: { ...s.downloads, [messageId]: { ...current, ...patch } } } : s
  })
}

function removeDownload(messageId: string): void {
  useFileTransfers.setState((s) => {
    const { [messageId]: _gone, ...rest } = s.downloads
    return { downloads: rest }
  })
}

class Download extends Transfer {
  private reassembler: Reassembler
  private headerOk = false
  /** Relay frames are decrypted one after another, in order. */
  private counter = 0
  private decrypting: Promise<void> = Promise.resolve()
  private answered = false
  private reportedPercent = 0

  constructor(
    transferId: string,
    readonly messageId: string,
    private readonly card: ChatFile,
  ) {
    super(transferId)
    this.reassembler = new Reassembler(card.size)
  }

  /** Asked for: the holder answers when it has a free slot. */
  requested(): void {
    this.startTimer(ANSWER_WAIT_MS, () => {
      this.fail(CANCEL_ERRORS.failed, 'failed')
    })
  }

  signal(signal: FileSignal): void {
    if (this.ended) return
    if (!this.answered) {
      this.answered = true
      this.clearTimer()
      patchDownload(this.messageId, { status: 'connecting' })
    }
    if (signal.kind === 'key') {
      this.peerKeyReceived(signal.publicKey)
      return
    }
    if (this.mode !== 'direct') return
    if (!this.direct) {
      if (forceRelay()) {
        this.toRelay()
        return
      }
      this.startDirect(false, {
        onSignal: (s) => {
          sendSignal(this.transferId, s)
        },
        onOpen: () => {
          this.clearTimer()
        },
        onMessage: (data) => {
          if (this.mode === 'direct') this.receive(data)
        },
        onClose: () => {
          if (this.mode === 'direct' && !this.reassembler.complete) this.toRelay()
        },
      })
    }
    this.direct?.signal(signal)
  }

  protected startOver(): void {
    this.reassembler = new Reassembler(this.card.size)
    this.headerOk = false
    this.counter = 0
    this.reportedPercent = 0
    patchDownload(this.messageId, { status: 'connecting', received: 0, relayed: true })
  }

  protected relayEvents(): RelayEvents {
    return {
      onOpen: () => {
        this.relayOpened()
      },
      onMessage: (data) => {
        this.decrypting = this.decrypting.then(() => this.decrypt(data))
      },
      onClose: () => {
        // Frames that arrived before the close may still be decrypting.
        void this.decrypting.then(() => {
          if (!this.reassembler.complete) this.relayFailed()
        })
      },
    }
  }

  protected relayFailed(): void {
    this.fail(DROPPED_ERROR, 'failed')
  }

  private async decrypt(frame: ArrayBuffer): Promise<void> {
    const key = this.relayKey
    if (this.ended || !key) return
    let plain: ArrayBuffer
    try {
      plain = await decryptChunk(key, this.counter++, frame)
    } catch {
      this.fail(INTACT_ERROR, 'failed')
      return
    }
    // receive() ignores it if the download ended meanwhile.
    this.receive(this.headerOk ? plain : new TextDecoder().decode(plain))
  }

  /** The header first (it must match the card), then chunks up to the card's size. */
  private receive(data: string | ArrayBuffer): void {
    if (this.ended) return
    if (!this.headerOk) {
      const h = typeof data === 'string' ? decodeHeader(data) : null
      const { messageId, card } = this
      if (h?.messageId !== messageId || h.size !== card.size || h.sha256 !== card.sha256) {
        this.fail(INTACT_ERROR, 'failed')
        return
      }
      this.headerOk = true
      patchDownload(messageId, { status: 'receiving' })
      return
    }
    if (typeof data === 'string') {
      this.fail(INTACT_ERROR, 'failed')
      return
    }
    try {
      this.reassembler.push(data)
    } catch {
      this.fail(INTACT_ERROR, 'failed')
      return
    }
    const received = this.reassembler.received
    const percent = Math.floor((received * 100) / this.card.size)
    if (percent !== this.reportedPercent) {
      this.reportedPercent = percent
      patchDownload(this.messageId, { received })
    }
    if (this.reassembler.complete) void this.finish()
  }

  /** All bytes are here: check the fingerprint, then save. */
  private async finish(): Promise<void> {
    const blob = this.reassembler.blob()
    const sha256 = await sha256Hex(blob).catch(() => '')
    // More bytes may have arrived meanwhile and failed the download.
    if (this.ended) return
    if (sha256 !== this.card.sha256) {
      this.fail(INTACT_ERROR, 'failed')
      return
    }
    // Done is sent before the slot is reused: the server counts this transfer until then.
    this.stop('done')
    const save = toSave.delete(this.messageId)
    if (!save || useChatFilePrefs.getState().showMedia) {
      keepMedia(this.messageId, this.card, blob)
    }
    if (save) await saveDownloaded(this.messageId, this.card, blob)
    else removeDownload(this.messageId)
  }

  /**
   * Ends the download and frees its slot. `end` is told to the server first (done, or why it was
   * cancelled), so it stops counting this transfer before the next request arrives.
   */
  stop(end?: 'done' | 'cancelled' | 'failed'): void {
    if (this.ended) return
    this.close()
    const { transferId } = this
    if (end === 'done') control.send({ type: 'file:done', transferId })
    else if (end) control.send({ type: 'file:cancel', transferId, reason: end })
    if (downloads.get(this.messageId) === this) downloads.delete(this.messageId)
    nextDownloads()
  }

  /** Nothing has come from the holder yet. */
  get unanswered(): boolean {
    return !this.answered
  }

  fail(error: string, cancel?: 'cancelled' | 'failed'): void {
    if (this.ended) return
    this.stop(cancel)
    toSave.delete(this.messageId)
    patchDownload(this.messageId, { status: 'failed', error })
  }
}

async function saveDownloaded(messageId: string, card: ChatFile, blob: Blob): Promise<void> {
  try {
    await saveFile(blob, card.name)
    patchDownload(messageId, { status: 'done', received: card.size })
  } catch {
    patchDownload(messageId, { status: 'failed', error: SAVE_ERROR })
  }
}

function availableCard(messageId: string): ChatFile | undefined {
  const m = useChat.getState().messages.find((x) => x.id === messageId)
  return m && m.deleted !== true && m.fileAvailable !== false ? m.file : undefined
}

function request(messageId: string, card: ChatFile): void {
  const download = new Download(ulid(), messageId, card)
  downloads.set(messageId, download)
  const sent = control.send({
    type: 'file:request',
    messageId,
    transferId: download.transferId,
  })
  if (sent) download.requested()
  else download.fail(OFFLINE_ERROR)
}

/** Starts queued downloads while there are free slots. */
function nextDownloads(): void {
  while (downloads.size < FILE_LIMITS.maxDownloadsPerRequester) {
    const messageId = downloadQueue.shift()
    if (messageId === undefined) return
    const card = availableCard(messageId)
    if (card) request(messageId, card)
    else {
      toSave.delete(messageId)
      patchDownload(messageId, { status: 'failed', error: GONE_ERROR })
    }
  }
}

function downloadOf(transferId: string): Download | undefined {
  for (const d of downloads.values()) if (d.transferId === transferId) return d
  return undefined
}

/** Downloads a file shown in chat and saves it (again, if it was downloaded before). */
export function startDownload(messageId: string): void {
  const kept = media.get(messageId)
  const keptCard = kept && cardOf(messageId)
  if (kept && keptCard) {
    // Already on this page (it is shown in the chat): nothing to transfer.
    const { size } = keptCard
    setDownload(messageId, { status: 'receiving', received: size, size, relayed: false })
    void saveDownloaded(messageId, keptCard, kept.blob)
    return
  }
  if (downloads.has(messageId)) {
    // Being loaded to be shown: saved too, once it is here.
    toSave.add(messageId)
    return
  }
  const queued = downloadQueue.indexOf(messageId)
  if (queued >= 0) downloadQueue.splice(queued, 1)
  const card = availableCard(messageId)
  if (!card) return
  setDownload(messageId, { status: 'waiting', received: 0, size: card.size, relayed: false })
  toSave.add(messageId)
  // Ahead of what is only loaded to be shown.
  const firstShown = downloadQueue.findIndex((id) => !toSave.has(id))
  downloadQueue.splice(firstShown < 0 ? downloadQueue.length : firstShown, 0, messageId)
  nextDownloads()
}

/** Stops a download; its card goes back to Download. */
export function cancelDownload(messageId: string): void {
  const queued = downloadQueue.indexOf(messageId)
  if (queued >= 0) downloadQueue.splice(queued, 1)
  toSave.delete(messageId)
  declined.add(messageId)
  downloads.get(messageId)?.stop('cancelled')
  removeDownload(messageId)
}

/** The file's holder left: its downloads end, including ones still queued here. */
export function fileUnavailable(messageId: string): void {
  const queued = downloadQueue.indexOf(messageId)
  if (queued >= 0) {
    downloadQueue.splice(queued, 1)
    toSave.delete(messageId)
    patchDownload(messageId, { status: 'failed', error: GONE_ERROR })
  }
  downloads.get(messageId)?.fail(GONE_ERROR)
}

/**
 * The server refused a `file:request` (a `room:error`, which carries no transfer id). It answers
 * requests in order and only refusals get a reply, so this fails the oldest download the holder
 * hasn't answered yet, and whose file isn't already known to be gone (that card has its own
 * state). The refusal may belong to another request, so the download is cancelled on the server
 * too: its slot and the holder's are freed (a cancel for a transfer the server never had is ignored).
 */
export function fileRequestRefused(): void {
  for (const [messageId, download] of downloads) {
    if (download.unanswered && availableCard(messageId) !== undefined) {
      download.fail(CANCEL_ERRORS.failed, 'failed')
      return
    }
  }
}

/**
 * The control connection dropped (or the room was left): the server has forgotten every transfer
 * of this page, so they all end here too. Shared files stay held, to be claimed again. Media that
 * was only being loaded to be shown goes back to not loaded, so it loads again once reconnected.
 */
export function abortTransfers(): void {
  if (uploads.size > 0 || uploadQueue.length > 0) {
    for (const upload of uploads.values()) upload.close()
    uploads.clear()
    uploadQueue.length = 0
    countUploads()
  }
  for (const messageId of downloadQueue.splice(0)) {
    if (toSave.delete(messageId)) {
      patchDownload(messageId, { status: 'failed', error: DROPPED_ERROR })
    } else removeDownload(messageId)
  }
  for (const download of [...downloads.values()]) {
    const save = toSave.has(download.messageId)
    download.fail(DROPPED_ERROR)
    if (!save) removeDownload(download.messageId)
  }
}

// ---------------------------------------------------------------------------
// Server messages
// ---------------------------------------------------------------------------

/** Someone wants a file this page holds. */
export function onFileRequest(msg: ServerMessageOf<'file:request'>): void {
  const { transferId, messageId } = msg
  if (uploads.has(transferId) || uploadQueue.some((q) => q.transferId === transferId)) return
  if (!held.has(messageId)) {
    control.send({ type: 'file:cancel', transferId, reason: 'failed' })
    return
  }
  if (uploads.size >= FILE_LIMITS.maxUploadsPerHolder) uploadQueue.push({ transferId, messageId })
  else startUpload(transferId, messageId)
}

export function onFileSignal(msg: ServerMessageOf<'file:signal'>): void {
  const upload = uploads.get(msg.transferId)
  if (upload) upload.signal(msg.signal)
  else downloadOf(msg.transferId)?.signal(msg.signal)
}

/** The other side (or the server) ended a transfer. */
export function onFileCancel(msg: ServerMessageOf<'file:cancel'>): void {
  const queued = uploadQueue.findIndex((q) => q.transferId === msg.transferId)
  if (queued >= 0) uploadQueue.splice(queued, 1)
  const upload = uploads.get(msg.transferId)
  if (upload) endUpload(upload)
  downloadOf(msg.transferId)?.fail(CANCEL_ERRORS[msg.reason])
}

/** The downloader has the file, verified. */
export function onFileDone(msg: ServerMessageOf<'file:done'>): void {
  const upload = uploads.get(msg.transferId)
  if (upload) endUpload(upload)
}

export function onRelayTicket(msg: ServerMessageOf<'file:relay-ticket'>): void {
  const transfer = uploads.get(msg.transferId) ?? downloadOf(msg.transferId)
  transfer?.ticketReceived(msg.ticket)
}
