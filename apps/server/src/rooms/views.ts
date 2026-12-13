import type { ChatMessage, HostMemberView, MemberView, RoomView, TabMeta } from '@codeshare/shared'
import { isOnline, type Member, type Room, type StoredMessage, type StoredTab } from './types'

/** Public view of a tab (never includes the owner's clientId). */
export function toTabView(t: StoredTab): TabMeta {
  return {
    id: t.id,
    title: t.title,
    language: t.language,
    ownerId: t.ownerId,
    createdAt: t.createdAt,
    ...(t.locked ? { lockedBy: t.ownerId } : {}),
  }
}

/** Public view of a chat message (never includes the author's clientId). */
export function toChatView(m: StoredMessage): ChatMessage {
  return {
    id: m.id,
    authorId: m.authorId,
    authorName: m.authorName,
    text: m.text,
    createdAt: m.createdAt,
    version: m.version,
    ...(m.editedAt !== undefined ? { editedAt: m.editedAt } : {}),
    ...(m.deleted ? { deleted: true as const } : {}),
  }
}

/**
 * Builds the public view of a member. Fields are copied explicitly (never spread) so that private
 * fields such as `clientId` and `ip` can't leak by accident.
 */
export function toMemberView(room: Room, member: Member): MemberView {
  return {
    memberId: member.memberId,
    name: member.name,
    deviceLabel: member.deviceLabel,
    role: member.clientId === room.hostClientId ? 'host' : 'member',
    joinedAt: member.joinedAt,
    online: isOnline(member),
    lastSeen: member.lastSeen,
  }
}

/** Host-only view: includes the member's IP. */
export function toHostMemberView(room: Room, member: Member): HostMemberView {
  return { ...toMemberView(room, member), ip: member.ip }
}

/** The member view appropriate for `viewer`: with IPs only if the viewer is the current host. */
export function memberViewFor(
  room: Room,
  member: Member,
  viewer: Member,
): MemberView | HostMemberView {
  return isHost(room, viewer) ? toHostMemberView(room, member) : toMemberView(room, member)
}

export function isHost(room: Room, member: Member): boolean {
  return member.clientId === room.hostClientId
}

export function hostMemberId(room: Room): string {
  const host = room.members.get(room.hostClientId)
  // The host is always a member while the room exists; fall back defensively.
  return host?.memberId ?? '________________'
}

export function toRoomView(room: Room, viewer: Member): RoomView {
  const members = [...room.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)
  const base = {
    code: room.code,
    createdAt: room.createdAt,
    hostMemberId: hostMemberId(room),
    settings: structuredClone(room.settings),
    you: viewer.memberId,
    messages: room.messages.map(toChatView),
    tombstones: [...room.tombstones],
    tabs: [...room.tabs.values()].map(toTabView),
  }
  return isHost(room, viewer)
    ? { ...base, viewerRole: 'host', members: members.map((m) => toHostMemberView(room, m)) }
    : { ...base, viewerRole: 'member', members: members.map((m) => toMemberView(room, m)) }
}
