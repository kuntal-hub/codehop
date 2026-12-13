import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { TAB_TEXT_FIELD, collabDocName, collabStatelessSchema } from '@codeshare/shared'
import { ORIGIN } from './helpers'

/** `ws` with the allowed Origin header, so the server accepts the upgrade. */
class OriginWebSocket extends WebSocket {
  constructor(url: string, protocols?: string | string[]) {
    super(url, protocols, { origin: ORIGIN })
  }
}

export interface OpenTab {
  doc: Y.Doc
  text: Y.Text
  provider: HocuspocusProvider
  /** Reasons from `rejected` stateless notices. */
  rejections: string[]
  /** Becomes true when authentication is refused. */
  denied: boolean
}

/** One /collab socket (like one browser) that can open several tabs over it. */
export class CollabClient {
  readonly socket: HocuspocusProviderWebsocket
  private readonly open: OpenTab[] = []

  constructor(httpUrl: string) {
    this.socket = new HocuspocusProviderWebsocket({
      url: `${httpUrl.replace(/^http/, 'ws')}/collab`,
      WebSocketPolyfill: OriginWebSocket,
      maxAttempts: 1,
    })
  }

  /**
   * Opens a tab and resolves once it is synced (or rejects if access is denied). Pass `doc` to
   * reconnect an existing copy, as a browser does after a server restart.
   */
  openTab(roomCode: string, tabId: string, token: string, doc = new Y.Doc()): Promise<OpenTab> {
    const entry: OpenTab = {
      doc,
      text: doc.getText(TAB_TEXT_FIELD),
      provider: undefined as unknown as HocuspocusProvider,
      rejections: [],
      denied: false,
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out syncing tab'))
      }, 3000)
      entry.provider = new HocuspocusProvider({
        websocketProvider: this.socket,
        name: collabDocName(roomCode, tabId),
        document: doc,
        token,
        onSynced: () => {
          clearTimeout(timer)
          resolve(entry)
        },
        onAuthenticationFailed: () => {
          entry.denied = true
          clearTimeout(timer)
          reject(new Error('denied'))
        },
        onStateless: ({ payload }) => {
          const parsed = collabStatelessSchema.safeParse(JSON.parse(payload))
          if (parsed.success) entry.rejections.push(parsed.data.reason)
        },
      })
      entry.provider.attach()
      this.open.push(entry)
    })
  }

  destroy(): void {
    for (const t of this.open) t.provider.destroy()
    this.socket.destroy()
  }
}

/** Polls until `check` passes or the timeout expires. */
export async function eventually(check: () => void, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  for (;;) {
    try {
      check()
      return
    } catch (err) {
      if (Date.now() - start > timeoutMs) throw err
      await new Promise((r) => setTimeout(r, 20))
    }
  }
}
