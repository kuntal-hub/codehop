import type { FileSignal } from '@codehop/shared'
import { STUN_URLS } from '../config'

/*
 * The direct path: one WebRTC data channel between the two browsers. Kept thin on purpose; what to
 * send and when to give up on it is decided in transfers.ts.
 */

/** Above this much queued in the channel, the sender waits. */
const MAX_BUFFERED_BYTES = 1024 * 1024
/** …until the queue is down to this. */
const LOW_BUFFERED_BYTES = 256 * 1024

export interface DirectEvents {
  /** Setup data to pass to the other browser (`file:signal`). */
  onSignal(signal: FileSignal): void
  onOpen(): void
  onMessage(data: string | ArrayBuffer): void
  /** The channel closed or the connection failed (not called after `close()`). */
  onClose(): void
}

export interface DirectTransport {
  /** Setup data from the other browser. */
  signal(signal: FileSignal): void
  /** Sends one message; resolves when there is room to send the next. Rejects once closed. */
  send(data: string | ArrayBuffer): Promise<void>
  close(): void
}

/** The holder is the initiator: it opens the channel and makes the offer. */
export function createDirectTransport(initiator: boolean, events: DirectEvents): DirectTransport {
  const pc = new RTCPeerConnection({ iceServers: STUN_URLS.map((urls) => ({ urls })) })
  let channel: RTCDataChannel | undefined
  let closed = false
  let drained: (() => void) | undefined
  /** Remote descriptions and candidates are applied one after another, in arrival order. */
  let applying: Promise<void> = Promise.resolve()

  const isOpen = () => !closed

  const release = () => {
    drained?.()
    drained = undefined
  }

  const fail = () => {
    if (closed) return
    closed = true
    release()
    channel?.close()
    pc.close()
    events.onClose()
  }

  const setUp = (ch: RTCDataChannel) => {
    channel = ch
    ch.binaryType = 'arraybuffer'
    ch.bufferedAmountLowThreshold = LOW_BUFFERED_BYTES
    ch.onbufferedamountlow = release
    ch.onopen = () => {
      if (!closed) events.onOpen()
    }
    ch.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (!closed) events.onMessage(e.data)
    }
    ch.onclose = fail
    ch.onerror = fail
  }

  pc.onicecandidate = (e) => {
    if (closed) return
    if (e.candidate) {
      events.onSignal({
        kind: 'ice',
        candidate: e.candidate.candidate,
        sdpMid: e.candidate.sdpMid,
        sdpMLineIndex: e.candidate.sdpMLineIndex,
      })
    } else {
      events.onSignal({ kind: 'end-of-candidates' })
    }
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') fail()
  }

  if (initiator) {
    setUp(pc.createDataChannel('file', { ordered: true }))
    applying = (async () => {
      await pc.setLocalDescription(await pc.createOffer())
      if (isOpen() && pc.localDescription) {
        events.onSignal({ kind: 'offer', sdp: pc.localDescription.sdp })
      }
    })().catch(fail)
  } else {
    pc.ondatachannel = (e) => {
      setUp(e.channel)
    }
  }

  const apply = async (signal: FileSignal) => {
    switch (signal.kind) {
      case 'offer':
        await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
        await pc.setLocalDescription(await pc.createAnswer())
        if (isOpen() && pc.localDescription) {
          events.onSignal({ kind: 'answer', sdp: pc.localDescription.sdp })
        }
        return
      case 'answer':
        await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
        return
      case 'ice':
        // A candidate the browser can't use is not fatal: others may work.
        await pc
          .addIceCandidate({
            candidate: signal.candidate,
            sdpMid: signal.sdpMid,
            sdpMLineIndex: signal.sdpMLineIndex,
          })
          .catch(() => undefined)
        return
      case 'end-of-candidates':
      case 'key':
        return
    }
  }

  return {
    signal(signal) {
      applying = applying.then(() => (closed ? undefined : apply(signal))).catch(fail)
    },
    async send(data) {
      const ch = channel
      if (closed || ch?.readyState !== 'open') throw new Error('The data channel is closed.')
      if (typeof data === 'string') ch.send(data)
      else ch.send(data)
      if (ch.bufferedAmount > MAX_BUFFERED_BYTES) {
        await new Promise<void>((resolve) => {
          drained = resolve
        })
      }
    },
    close() {
      if (closed) return
      closed = true
      release()
      channel?.close()
      pc.close()
    },
  }
}
