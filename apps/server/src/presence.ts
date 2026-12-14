import { isListed, type PresenceEntry } from '@codeshare/shared'
import type { RoomManager } from './rooms/RoomManager'
import type { Connection, Member, Room } from './rooms/types'
import { isHost } from './rooms/views'

/** What one connection asked for with `presence:sync`. */
interface Subscriber {
  /** May others see this connection? ("Appear offline" turns it off.) */
  visible: boolean
  /** Public ids this connection follows. */
  watching: Set<string>
  /** What it was last told about each of them, so only changes are sent. */
  readonly sent: Map<string, string>
}

/**
 * Who of "your people" is online (in memory only, like everything else). Someone appears to you
 * only if they are visible and you follow each other: a public id alone is not enough to watch
 * somebody. Connections that never sent `presence:sync` are neither seen nor told anything.
 */
export class PresenceService {
  private readonly subs = new Map<Connection, Subscriber>()
  /** publicId → its subscribed connections (several tabs or devices). */
  private readonly byId = new Map<string, Set<Connection>>()
  /** publicId → the connections following it. */
  private readonly watchers = new Map<string, Set<Connection>>()

  constructor(private readonly rooms: RoomManager) {
    // Joining or leaving a room switches between "online" and "in a room".
    const onMember = (_room: Room, member: Member | undefined) => {
      if (member?.publicId !== undefined) this.refresh(member.publicId)
    }
    rooms.events.memberOnline.add(onMember)
    rooms.events.memberOffline.add(onMember)
    rooms.events.memberRemoved.add(onMember)
    rooms.events.roomDestroyed.add((room) => {
      for (const m of room.members.values()) if (m.publicId !== undefined) this.refresh(m.publicId)
    })
    // Whether a room can be joined follows who hosts it and its `listed` setting.
    rooms.events.hostChanged.add((room, host, previous) => {
      onMember(room, host)
      onMember(room, previous)
    })
    rooms.events.settingsChanged.add((room) => {
      onMember(room, room.members.get(room.hostMemberId))
    })
  }

  /** Number of subscribed connections (for tests and logs). */
  get size(): number {
    return this.subs.size
  }

  /** Replaces what `conn` follows, and answers with everyone it follows. */
  sync(conn: Connection, people: string[], visible: boolean): void {
    const me = conn.publicId
    if (me === undefined) return
    let sub = this.subs.get(conn)
    if (!sub) {
      sub = { visible, watching: new Set(), sent: new Map() }
      this.subs.set(conn, sub)
      addTo(this.byId, me, conn)
    }
    for (const id of sub.watching) removeFrom(this.watchers, id, conn)
    sub.visible = visible
    sub.watching = new Set(people.filter((id) => id !== me))
    for (const id of sub.watching) addTo(this.watchers, id, conn)

    sub.sent.clear()
    const entries = [...sub.watching].map((id) => this.entryFor(id, me))
    for (const e of entries) sub.sent.set(e.publicId, entryKey(e))
    conn.send({ type: 'presence:update', people: entries })

    // How we look to others depends on our switch and on whom we follow back.
    this.refresh(me)
  }

  /** The connection closed. */
  disconnect(conn: Connection): void {
    const sub = this.subs.get(conn)
    const me = conn.publicId
    if (!sub || me === undefined) return
    this.subs.delete(conn)
    removeFrom(this.byId, me, conn)
    for (const id of sub.watching) removeFrom(this.watchers, id, conn)
    this.refresh(me)
  }

  /** Tells everyone following `publicId` how it looks to them now, if that changed. */
  refresh(publicId: string): void {
    for (const watcher of this.watchers.get(publicId) ?? []) {
      const sub = this.subs.get(watcher)
      const viewer = watcher.publicId
      if (!sub || viewer === undefined) continue
      const entry = this.entryFor(publicId, viewer)
      const key = entryKey(entry)
      if (sub.sent.get(publicId) === key) continue
      sub.sent.set(publicId, key)
      watcher.send({ type: 'presence:update', people: [entry] })
    }
  }

  /**
   * Whether `conn` and `publicId` see each other: `conn` follows them, and they are visible and
   * follow `conn`'s user back. Invitations need this.
   */
  canReach(conn: Connection, publicId: string): boolean {
    const me = conn.publicId
    const sub = this.subs.get(conn)
    if (me === undefined || !sub?.watching.has(publicId)) return false
    return this.entryFor(publicId, me).status !== 'offline'
  }

  /** Every subscribed connection of `publicId`. */
  connectionsOf(publicId: string): Connection[] {
    return [...(this.byId.get(publicId) ?? [])]
  }

  /** The connections of `publicId` that `viewer` may reach (visible, and following `viewer`). */
  connectionsVisibleTo(publicId: string, viewer: string): Connection[] {
    return [...(this.byId.get(publicId) ?? [])].filter((c) => {
      const sub = this.subs.get(c)
      return sub?.visible === true && sub.watching.has(viewer)
    })
  }

  /**
   * The room `conn`'s user may join through `publicId`: one they host and keep listed, as long as
   * the two see each other. Undefined if there is none.
   */
  joinableRoomOf(conn: Connection, publicId: string): string | undefined {
    const me = conn.publicId
    if (me === undefined || !this.canReach(conn, publicId)) return undefined
    for (const c of this.connectionsVisibleTo(publicId, me)) {
      const code = this.hostedListedRoom(c)
      if (code !== undefined) return code
    }
    return undefined
  }

  /** The code of the room `c` is in, if `c`'s user hosts it and it is listed. */
  private hostedListedRoom(c: Connection): string | undefined {
    const ctx = this.rooms.contextOf(c)
    if (!ctx || !isHost(ctx.room, ctx.member) || !isListed(ctx.room.settings)) return undefined
    return ctx.room.code
  }

  /** How `publicId` looks to `viewer`: offline unless visible and following the viewer back. */
  private entryFor(publicId: string, viewer: string): PresenceEntry {
    let name: string | undefined
    let shown = false
    let inRoom = false
    let joinable = false
    for (const c of this.byId.get(publicId) ?? []) {
      const sub = this.subs.get(c)
      if (!sub?.visible || !sub.watching.has(viewer)) continue
      shown = true
      name ??= c.name
      if (c.roomCode !== undefined) inRoom = true
      if (!joinable && this.hostedListedRoom(c) !== undefined) joinable = true
    }
    if (!shown) return { publicId, status: 'offline' }
    return {
      publicId,
      status: inRoom ? 'in-room' : 'online',
      ...(name !== undefined ? { name } : {}),
      ...(joinable ? { joinable: true as const } : {}),
    }
  }
}

function entryKey(e: PresenceEntry): string {
  return `${e.status}\u0000${e.name ?? ''}\u0000${e.joinable === true ? '1' : ''}`
}

function addTo(map: Map<string, Set<Connection>>, key: string, conn: Connection): void {
  let set = map.get(key)
  if (!set) {
    set = new Set()
    map.set(key, set)
  }
  set.add(conn)
}

function removeFrom(map: Map<string, Set<Connection>>, key: string, conn: Connection): void {
  const set = map.get(key)
  if (!set) return
  set.delete(conn)
  if (set.size === 0) map.delete(key)
}
