import type {
  Blocklist,
  ChatMessage,
  HostChangeView,
  HostMemberView,
  JoinRequestView,
  MemberView,
  RoomView,
  TabMeta,
} from '@codehop/shared'
import {
  isOnline,
  type JoinRequest,
  type Member,
  type Room,
  type StoredMessage,
  type StoredTab,
} from './types'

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
    ...(m.system ? { system: true as const } : {}),
    ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
    ...(m.file !== undefined ? { file: { ...m.file }, fileAvailable: m.holder !== undefined } : {}),
  }
}

/**
 * Public ids travel only between host and members: the host sees everyone's, a member sees the
 * host's (and their own). Members never learn each other's, so they can't be linked across rooms.
 */
function sharesPublicId(room: Room, member: Member, viewer: Member): boolean {
  return viewer === member || isHost(room, viewer) || isHost(room, member)
}

/**
 * Builds the public view of `member` as `viewer` sees it. Fields are copied explicitly (never
 * spread) so that private fields such as `clientId` and `ip` can't leak by accident.
 */
export function toMemberView(room: Room, member: Member, viewer: Member): MemberView {
  return {
    memberId: member.memberId,
    name: member.name,
    deviceLabel: member.deviceLabel,
    role: member.memberId === room.hostMemberId ? 'host' : 'member',
    joinedAt: member.joinedAt,
    online: isOnline(member),
    lastSeen: member.lastSeen,
    ...(member.publicId !== undefined && sharesPublicId(room, member, viewer)
      ? { publicId: member.publicId }
      : {}),
  }
}

/** Host-only view: includes the member's IP. */
export function toHostMemberView(room: Room, member: Member, viewer: Member): HostMemberView {
  return { ...toMemberView(room, member, viewer), ip: member.ip }
}

/** The member view appropriate for `viewer`: with IPs only if the viewer is the current host. */
export function memberViewFor(
  room: Room,
  member: Member,
  viewer: Member,
): MemberView | HostMemberView {
  return isHost(room, viewer)
    ? toHostMemberView(room, member, viewer)
    : toMemberView(room, member, viewer)
}

export function isHost(room: Room, member: Member): boolean {
  return member.memberId === room.hostMemberId
}

/** Host-only: removed members and blocked IPs. */
export function toBlocklist(room: Room): Blocklist {
  return { memberIds: [...room.blocked.memberIds], ips: [...room.blocked.ips] }
}

/** Host-only view of a join request (includes the requester's IP). */
export function toJoinRequestView(r: JoinRequest): JoinRequestView {
  return {
    requestId: r.requestId,
    name: r.name,
    deviceLabel: r.deviceLabel,
    ip: r.ip,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
  }
}

function sortedMembers(room: Room): Member[] {
  return [...room.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)
}

/**
 * What `viewer` learns when the host changes. Only the new host gets IPs, the pending join
 * requests and a fresh host secret; everyone else, including the previous host, gets public views.
 */
export function toHostChangeView(room: Room, viewer: Member, hostSecret: string): HostChangeView {
  const members = sortedMembers(room)
  return isHost(room, viewer)
    ? {
        viewerRole: 'host',
        members: members.map((m) => toHostMemberView(room, m, viewer)),
        joinRequests: [...room.joinRequests.values()].map(toJoinRequestView),
        hostSecret,
        blocked: toBlocklist(room),
      }
    : { viewerRole: 'member', members: members.map((m) => toMemberView(room, m, viewer)) }
}

export function toRoomView(room: Room, viewer: Member): RoomView {
  const members = sortedMembers(room)
  const base = {
    code: room.code,
    createdAt: room.createdAt,
    hostMemberId: room.hostMemberId,
    settings: structuredClone(room.settings),
    you: viewer.memberId,
    messages: room.messages.map(toChatView),
    tombstones: [...room.tombstones],
    receipts: [...room.receipts].map(([memberId, r]) => ({
      memberId,
      delivered: r.delivered,
      read: r.read,
    })),
    tabs: [...room.tabs.values()].map(toTabView),
  }
  return isHost(room, viewer)
    ? {
        ...base,
        viewerRole: 'host',
        members: members.map((m) => toHostMemberView(room, m, viewer)),
        joinRequests: [...room.joinRequests.values()].map(toJoinRequestView),
        blocked: toBlocklist(room),
      }
    : {
        ...base,
        viewerRole: 'member',
        members: members.map((m) => toMemberView(room, m, viewer)),
      }
}
