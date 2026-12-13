import type { HostChangeView, HostMemberView, MemberView, RoomView } from '@codeshare/shared'

/** A member as the UI holds it: `ip` is only ever present when we are the host. */
export type MemberInfo = MemberView & { ip?: string }

export interface RoomInfo {
  code: string
  createdAt: number
  hostMemberId: string
  settings: RoomView['settings']
  you: string
  viewerRole: RoomView['viewerRole']
}

export function roomInfoFromView(view: RoomView): RoomInfo {
  return {
    code: view.code,
    createdAt: view.createdAt,
    hostMemberId: view.hostMemberId,
    settings: view.settings,
    you: view.you,
    viewerRole: view.viewerRole,
  }
}

/** Room info after the host changed, from the viewer's own copy of the change. */
export function applyHostChange(
  info: RoomInfo,
  hostMemberId: string,
  view: HostChangeView,
): RoomInfo {
  return { ...info, hostMemberId, viewerRole: view.viewerRole }
}

/** Insert or replace a member, keeping join order. */
export function upsertMember(
  members: MemberInfo[],
  member: MemberView | HostMemberView,
): MemberInfo[] {
  const i = members.findIndex((m) => m.memberId === member.memberId)
  if (i < 0) return [...members, member].sort((a, b) => a.joinedAt - b.joinedAt)
  const next = members.slice()
  next[i] = member
  return next
}

export function removeMember(members: MemberInfo[], memberId: string): MemberInfo[] {
  return members.filter((m) => m.memberId !== memberId)
}

export function onlineCount(members: MemberInfo[]): number {
  return members.reduce((n, m) => n + (m.online ? 1 : 0), 0)
}
