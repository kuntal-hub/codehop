import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import * as Y from 'yjs'
import {
  TAB_TEXT_FIELD,
  collabDocName,
  collabStatelessSchema,
  colorForMember,
  type CollabStateless,
} from '@codehop/shared'
import type { Awareness } from 'y-protocols/awareness'
import { COLLAB_URL } from '../config'
import { mirrorCursorFields } from './presence'

/** One tab's live document. Replaced by a fresh object when the tab is reloaded. */
export interface TabDoc {
  readonly tabId: string
  /** Unique per opened copy; changes when the tab is reloaded (use as a React key). */
  readonly instance: number
  readonly doc: Y.Doc
  readonly text: Y.Text
  /** Absent for local (solo) documents. */
  readonly provider?: HocuspocusProvider
  readonly awareness: Awareness
  synced: boolean
}

export type RejectReason = CollabStateless['reason']

interface Me {
  name: string
  memberId: string
}

/**
 * Keeps a Hocuspocus provider for every tab of the current room, multiplexed over one `/collab`
 * socket. Syncing every tab (not just the visible one) keeps background tabs current and gives
 * export and restore (phases 5–6) the content they need.
 */
export class CollabManager {
  private socket: HocuspocusProviderWebsocket | null = null
  private roomCode: string | null = null
  private token = ''
  private me: Me = { name: '', memberId: '' }
  private readonly docs = new Map<string, TabDoc>()
  private readonly cleanups = new Map<string, (destroyDoc: boolean) => void>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  private instances = 0
  /** Called when the server refused one of our edits (the tab is then reloaded). */
  onRejected: (tabId: string, reason: RejectReason) => void = () => undefined

  /** Enters a room (or refreshes the token) and opens/closes providers to match `tabIds`. */
  sync(roomCode: string, token: string, tabIds: readonly string[], me: Me): void {
    if (this.roomCode !== roomCode) {
      this.leave()
      this.roomCode = roomCode
    }
    const tokenChanged = this.token !== token
    this.token = token
    this.me = me
    if (!this.socket) {
      this.socket = new HocuspocusProviderWebsocket({ url: COLLAB_URL, maxDelay: 5000 })
    }

    const wanted = new Set(tabIds)
    for (const id of [...this.docs.keys()]) if (!wanted.has(id)) this.close(id)
    for (const id of tabIds) {
      const existing = this.docs.get(id)
      if (!existing) this.open(id)
      // A new session token (e.g. after rejoining) needs a fresh authentication. Keep the Y.Doc:
      // its content syncs back into the server, which is what restores tabs after a restart.
      else if (tokenChanged) this.open(id, existing.doc)
    }
    for (const t of this.docs.values()) this.applyMe(t)
    this.changed()
  }

  /** Updates our name on every open tab's presence. */
  setName(name: string): void {
    this.me = { ...this.me, name }
    for (const t of this.docs.values()) this.applyMe(t)
  }

  get(tabId: string): TabDoc | undefined {
    return this.docs.get(tabId)
  }

  /** Throws away the local copy and loads the tab fresh from the server. */
  reload(tabId: string): void {
    if (!this.docs.has(tabId)) return
    this.open(tabId)
    this.changed()
  }

  /** Closes the shared socket but keeps every document (the page is hidden for a long time). */
  pause(): void {
    this.socket?.disconnect()
  }

  /** Reconnects after `pause`; every open tab signs in and syncs again. */
  resume(): void {
    void this.socket?.connect()
  }

  leave(): void {
    for (const id of [...this.docs.keys()]) this.close(id)
    this.socket?.destroy()
    this.socket = null
    this.roomCode = null
    this.token = ''
    this.changed()
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = (): number => this.version

  // -------------------------------------------------------------------------

  private open(tabId: string, keepDoc?: Y.Doc): void {
    const roomCode = this.roomCode
    const socket = this.socket
    if (roomCode === null || !socket) return
    this.teardown(tabId, keepDoc !== undefined)

    const doc = keepDoc ?? new Y.Doc()
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: collabDocName(roomCode, tabId),
      document: doc,
      token: () => this.token,
      onStateless: ({ payload }) => {
        let data: unknown
        try {
          data = JSON.parse(payload)
        } catch {
          return
        }
        const parsed = collabStatelessSchema.safeParse(data)
        if (!parsed.success) return
        // Not from inside the provider's own message handler: it is about to be destroyed.
        setTimeout(() => {
          if (this.docs.get(tabId) !== entry) return
          this.onRejected(tabId, parsed.data.reason)
          this.reload(tabId)
        }, 0)
      },
    })
    const awareness = provider.awareness
    if (!awareness) throw new Error('Hocuspocus provider has no awareness')
    const entry: TabDoc = {
      tabId,
      instance: ++this.instances,
      doc,
      text: doc.getText(TAB_TEXT_FIELD),
      provider,
      awareness,
      synced: false,
    }
    provider.on('synced', () => {
      if (this.docs.get(tabId) !== entry || entry.synced) return
      entry.synced = true
      this.changed()
    })
    const stopMirror = mirrorCursorFields(awareness)
    this.cleanups.set(tabId, (destroyDoc) => {
      stopMirror()
      provider.destroy()
      if (destroyDoc) doc.destroy()
    })
    this.docs.set(tabId, entry)
    this.applyMe(entry)
    provider.attach()
  }

  private applyMe(t: TabDoc): void {
    t.awareness.setLocalStateField('user', {
      name: this.me.name,
      memberId: this.me.memberId,
      ...colorForMember(this.me.memberId),
    })
  }

  private close(tabId: string): void {
    this.teardown(tabId, false)
    this.docs.delete(tabId)
  }

  private teardown(tabId: string, keepDoc: boolean): void {
    const cleanup = this.cleanups.get(tabId)
    this.cleanups.delete(tabId)
    cleanup?.(!keepDoc)
  }

  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }
}

export const collab = new CollabManager()
