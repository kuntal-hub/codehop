import { RELAY_URL } from '../config'

/*
 * The relay path: a WebSocket to Codehop's server that passes the holder's (already encrypted)
 * frames on to the requester. Kept thin on purpose; transfers.ts encrypts and decides.
 */

/** Above this much queued in the socket, the sender waits. */
const MAX_BUFFERED_BYTES = 1024 * 1024
/** How often a waiting sender looks again (WebSocket has no "buffer low" event). */
const DRAIN_POLL_MS = 20

export interface RelayEvents {
  onOpen(): void
  onMessage(data: ArrayBuffer): void
  /** The socket closed, with its close code (not called after `close()`). */
  onClose(code: number): void
}

export interface RelayTransport {
  /** Sends one frame; resolves when there is room to send the next. Rejects once closed. */
  send(data: ArrayBuffer): Promise<void>
  close(): void
}

export function createRelayTransport(ticket: string, events: RelayEvents): RelayTransport {
  const ws = new WebSocket(`${RELAY_URL}?ticket=${encodeURIComponent(ticket)}`)
  ws.binaryType = 'arraybuffer'
  let closed = false
  const usable = () => !closed && ws.readyState === WebSocket.OPEN

  ws.onopen = () => {
    if (!closed) events.onOpen()
  }
  ws.onmessage = (e: MessageEvent<unknown>) => {
    if (closed) return
    // The relay only ever passes binary frames on.
    if (e.data instanceof ArrayBuffer) events.onMessage(e.data)
    else ws.close()
  }
  ws.onclose = (e) => {
    if (closed) return
    closed = true
    events.onClose(e.code)
  }

  return {
    async send(data) {
      if (!usable()) throw new Error('The relay is closed.')
      ws.send(data)
      while (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        await new Promise((resolve) => setTimeout(resolve, DRAIN_POLL_MS))
        if (!usable()) throw new Error('The relay is closed.')
      }
    },
    close() {
      if (closed) return
      closed = true
      ws.close(1000)
    },
  }
}
