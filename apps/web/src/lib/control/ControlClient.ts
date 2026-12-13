import { parseServerMessage, type ClientMessage, type ServerMessage } from '@codeshare/shared'

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export interface ControlClientOptions {
  url: string
  /** Builds the hello message sent on every (re)connect. */
  hello: () => ClientMessage
  /** Max delay between reconnect attempts (§9: 5 s). */
  maxDelayMs?: number
}

/**
 * The /control WebSocket with automatic reconnect (exponential backoff + jitter). "connected"
 * means the hello/welcome handshake has completed and messages can be sent.
 */
export class ControlClient {
  private ws: WebSocket | null = null
  private attempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private _status: ConnectionStatus = 'connecting'
  private readonly messageListeners = new Set<(msg: ServerMessage) => void>()
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>()

  constructor(private readonly opts: ControlClientOptions) {}

  get status(): ConnectionStatus {
    return this._status
  }

  get isReady(): boolean {
    return this._status === 'connected'
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.attempt = 0
    window.addEventListener('offline', this.handleOffline)
    window.addEventListener('online', this.handleOnline)
    this.connect()
  }

  stop(): void {
    this.stopped = true
    window.removeEventListener('offline', this.handleOffline)
    window.removeEventListener('online', this.handleOnline)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.ws?.close()
    this.ws = null
    this.setStatus('disconnected')
  }

  /** The browser says the network is gone: don't wait for a dead socket to time out. */
  private readonly handleOffline = (): void => {
    const ws = this.ws
    if (!ws) return
    this.ws = null
    ws.close()
    this.setStatus('disconnected')
    this.scheduleReconnect()
  }

  /** Network is back: reconnect now instead of waiting for the backoff timer. */
  private readonly handleOnline = (): void => {
    if (this.stopped || this.ws) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.attempt = 0
    this.connect()
  }

  /** Sends if the handshake is done; returns false otherwise. */
  send(msg: ClientMessage): boolean {
    if (!this.isReady || this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(msg))
    return true
  }

  onMessage(fn: (msg: ServerMessage) => void): () => void {
    this.messageListeners.add(fn)
    return () => this.messageListeners.delete(fn)
  }

  onStatus(fn: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(fn)
    return () => this.statusListeners.delete(fn)
  }

  private setStatus(status: ConnectionStatus): void {
    if (status === this._status) return
    this._status = status
    for (const fn of this.statusListeners) fn(status)
  }

  private connect(): void {
    this.setStatus(this.attempt === 0 ? 'connecting' : 'disconnected')
    let ws: WebSocket
    try {
      ws = new WebSocket(this.opts.url)
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = ws

    ws.onopen = () => {
      ws.send(JSON.stringify(this.opts.hello()))
    }
    ws.onmessage = (event: MessageEvent) => {
      // Ignore late frames from a socket we already abandoned.
      if (this.ws !== ws || typeof event.data !== 'string') return
      const parsed = parseServerMessage(event.data)
      if (!parsed.ok) {
        console.warn('[control] ignored invalid server message:', parsed.error)
        return
      }
      if (parsed.value.type === 'welcome') {
        this.attempt = 0
        this.setStatus('connected')
      }
      for (const fn of this.messageListeners) fn(parsed.value)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.setStatus('disconnected')
      this.scheduleReconnect()
    }
    ws.onerror = () => {
      // onclose follows.
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    const max = this.opts.maxDelayMs ?? 5000
    const base = Math.min(max, 500 * 2 ** this.attempt)
    const delay = base / 2 + Math.random() * (base / 2)
    this.attempt++
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.connect()
    }, delay)
  }
}
