import { LIMITS, LOCK_RELEASE_DELAY_MS, type ClientMessageOf } from '@codeshare/shared'
import type { Logger } from '../log'
import type { Result, RoomManager } from './RoomManager'
import { isOnline, type Connection, type Member, type Room, type StoredTab } from './types'
import { isHost, toTabView } from './views'

/** What the tab layer needs from the collaborative-document layer (`/collab`). */
export interface TabContentStore {
  /** Keeps the tab's document alive until `closeTab`, optionally seeding it with text. */
  openTab(roomCode: string, tabId: string, initialContent?: string): void
  /** Disconnects every editor of the tab and frees its document. */
  closeTab(roomCode: string, tabId: string): void
  /** The tab's lock changed: re-evaluate who may write to it. */
  accessChanged(roomCode: string, tabId: string): void
}

export interface TabServiceOptions {
  /** Auto-unlock delay after the owner goes offline (§8). */
  lockReleaseMs?: number
  now?: () => number
}

const notInRoom: Result = { ok: false, code: 'not_in_room', message: 'Join a room first.' }
const notFound: Result = { ok: false, code: 'not_found', message: 'That tab no longer exists.' }
const ok: Result = { ok: true }

/**
 * Tab metadata and locks (§8). The server is authoritative: every action checks ownership or host
 * status, and lock changes are pushed to the collab layer so it can enforce read-only access.
 */
export class TabService {
  private readonly lockReleaseMs: number
  private readonly now: () => number

  constructor(
    private readonly rooms: RoomManager,
    private readonly content: TabContentStore,
    private readonly logger: Logger,
    opts: TabServiceOptions = {},
  ) {
    this.lockReleaseMs = opts.lockReleaseMs ?? LOCK_RELEASE_DELAY_MS
    this.now = opts.now ?? Date.now
    rooms.events.memberOffline.add((room, member) => {
      this.scheduleLockRelease(room, member)
    })
    rooms.events.memberOnline.add((room, member) => {
      this.cancelLockRelease(room, member)
    })
    // Someone who left or was removed can't come back to unlock: release their locks now.
    // Their tabs stay in the room; the host can close them.
    rooms.events.memberRemoved.add((room, member) => {
      for (const tab of room.tabs.values()) {
        if (tab.ownerClientId === member.clientId) this.setLocked(room, tab, false)
      }
    })
    rooms.events.roomDestroyed.add((room) => {
      this.closeAll(room)
    })
  }

  create(conn: Connection, msg: ClientMessageOf<'tab:create'>): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    const { room, member } = ctx

    const existing = room.tabs.get(msg.id)
    if (existing) {
      if (existing.ownerClientId !== member.clientId) {
        return { ok: false, code: 'forbidden', message: 'Tab id already in use.' }
      }
      // Resent create (e.g. after a reconnect): acknowledge with the stored tab.
      conn.send({ type: 'tab:created', tab: toTabView(existing) })
      return ok
    }
    if (room.tabs.size >= LIMITS.maxTabs) {
      return {
        ok: false,
        code: 'limit_reached',
        message: `A room can have at most ${String(LIMITS.maxTabs)} tabs.`,
      }
    }

    const tab: StoredTab = {
      id: msg.id,
      title: msg.title,
      language: msg.language,
      ownerClientId: member.clientId,
      ownerId: member.memberId,
      locked: false,
      createdAt: this.now(),
      releaseTimer: undefined,
    }
    room.tabs.set(tab.id, tab)
    this.content.openTab(room.code, tab.id, msg.content)
    this.rooms.broadcast(room, () => ({ type: 'tab:created', tab: toTabView(tab) }))
    this.logger.event('tab.created', { tabs: room.tabs.size })
    return ok
  }

  updateMeta(conn: Connection, msg: ClientMessageOf<'tab:update-meta'>): Result {
    const found = this.find(conn, msg.id)
    if (!found.ok) return found.result
    const { room, member, tab } = found
    // Anyone may rename or re-language an unlocked tab; a locked one only by its owner (or host).
    if (tab.locked && tab.ownerClientId !== member.clientId && !isHost(room, member)) {
      return { ok: false, code: 'forbidden', message: 'This tab is locked.' }
    }
    if (msg.title !== undefined) tab.title = msg.title
    if (msg.language !== undefined) tab.language = msg.language
    this.broadcastTab(room, tab)
    return ok
  }

  close(conn: Connection, id: string): Result {
    const found = this.find(conn, id)
    if (!found.ok) return found.result
    const { room, member, tab } = found
    if (tab.ownerClientId !== member.clientId && !isHost(room, member)) {
      return {
        ok: false,
        code: 'forbidden',
        message: 'Only the owner or the host can close a tab.',
      }
    }
    this.remove(room, tab)
    this.logger.event('tab.closed', { tabs: room.tabs.size })
    return ok
  }

  lock(conn: Connection, id: string): Result {
    const found = this.find(conn, id)
    if (!found.ok) return found.result
    const { room, member, tab } = found
    if (tab.ownerClientId !== member.clientId) {
      return { ok: false, code: 'forbidden', message: 'Only the owner can lock a tab.' }
    }
    this.setLocked(room, tab, true)
    return ok
  }

  /** The owner unlocks; the host can force-unlock any tab (§6). */
  unlock(conn: Connection, id: string): Result {
    const found = this.find(conn, id)
    if (!found.ok) return found.result
    const { room, member, tab } = found
    if (tab.ownerClientId !== member.clientId && !isHost(room, member)) {
      return { ok: false, code: 'forbidden', message: 'Only the owner or the host can unlock.' }
    }
    this.setLocked(room, tab, false)
    return ok
  }

  /** Lock or unlock every tab the caller owns. */
  setAllMine(conn: Connection, locked: boolean): Result {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return notInRoom
    for (const tab of ctx.room.tabs.values()) {
      if (tab.ownerClientId === ctx.member.clientId) this.setLocked(ctx.room, tab, locked)
    }
    return ok
  }

  // -------------------------------------------------------------------------

  private find(
    conn: Connection,
    id: string,
  ): { ok: true; room: Room; member: Member; tab: StoredTab } | { ok: false; result: Result } {
    const ctx = this.rooms.contextOf(conn)
    if (!ctx) return { ok: false, result: notInRoom }
    const tab = ctx.room.tabs.get(id)
    if (!tab) return { ok: false, result: notFound }
    return { ok: true, ...ctx, tab }
  }

  private setLocked(room: Room, tab: StoredTab, locked: boolean): void {
    clearReleaseTimer(tab)
    if (tab.locked === locked) return
    tab.locked = locked
    this.content.accessChanged(room.code, tab.id)
    this.broadcastTab(room, tab)
    this.logger.event(locked ? 'tab.locked' : 'tab.unlocked', {})
  }

  private remove(room: Room, tab: StoredTab): void {
    clearReleaseTimer(tab)
    room.tabs.delete(tab.id)
    this.content.closeTab(room.code, tab.id)
    this.rooms.broadcast(room, () => ({ type: 'tab:closed', id: tab.id }))
  }

  private broadcastTab(room: Room, tab: StoredTab): void {
    this.rooms.broadcast(room, () => ({ type: 'tab:updated', tab: toTabView(tab) }))
  }

  private scheduleLockRelease(room: Room, member: Member): void {
    for (const tab of room.tabs.values()) {
      if (!tab.locked || tab.ownerClientId !== member.clientId || tab.releaseTimer) continue
      tab.releaseTimer = setTimeout(() => {
        tab.releaseTimer = undefined
        const owner = room.members.get(tab.ownerClientId)
        if (room.tabs.get(tab.id) !== tab || (owner && isOnline(owner))) return
        this.setLocked(room, tab, false)
      }, this.lockReleaseMs)
      tab.releaseTimer.unref()
    }
  }

  private cancelLockRelease(room: Room, member: Member): void {
    for (const tab of room.tabs.values()) {
      if (tab.ownerClientId === member.clientId) clearReleaseTimer(tab)
    }
  }

  private closeAll(room: Room): void {
    for (const tab of room.tabs.values()) {
      clearReleaseTimer(tab)
      this.content.closeTab(room.code, tab.id)
    }
  }
}

function clearReleaseTimer(tab: StoredTab): void {
  if (tab.releaseTimer) clearTimeout(tab.releaseTimer)
  tab.releaseTimer = undefined
}
