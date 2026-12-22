import type { Receipt } from '@codehop/shared'
import type { ChatEntry } from './chatModel'
import type { MemberInfo } from './roomModel'

/** How far each member has got, by memberId. Kept when someone leaves: they did read it. */
export type Receipts = Partial<Record<string, { delivered: number; read: number }>>

/** Clock (waiting to send), one tick (the room has it), two ticks, two blue ticks. */
export type MessageStatus = 'pending' | 'sent' | 'delivered' | 'read'

type OwnMessage = Pick<ChatEntry, 'authorId' | 'createdAt' | 'pending'>
type Person = Pick<MemberInfo, 'memberId' | 'name' | 'online' | 'joinedAt'>

/** Adds receipts, never going back: a slow or older copy can't undo a newer one. */
export function mergeReceipts(current: Receipts, incoming: Receipt[]): Receipts {
  const next = { ...current }
  for (const r of incoming) {
    const old = next[r.memberId]
    next[r.memberId] = {
      delivered: Math.max(old?.delivered ?? 0, r.delivered),
      read: Math.max(old?.read ?? 0, r.read),
    }
  }
  return next
}

/**
 * Where your own message stands. It counts as delivered (or read) once everyone who was in the room
 * when it was sent has it. Someone who has gone offline without getting it isn't waited for: people
 * often just close the page, and the ticks would hang there for good.
 *
 * If nobody from back then is around, anyone who has read it since is enough.
 */
export function messageStatus(
  message: OwnMessage,
  members: Person[],
  receipts: Receipts,
): MessageStatus {
  if (message.pending) return 'pending'
  const at = message.createdAt
  const got = (id: string) => (receipts[id]?.delivered ?? 0) >= at
  const read = (id: string) => (receipts[id]?.read ?? 0) >= at
  const audience = members
    .filter((m) => m.memberId !== message.authorId && m.joinedAt <= at)
    .filter((m) => m.online || got(m.memberId))
    .map((m) => m.memberId)
  if (audience.length > 0) {
    return audience.every(read) ? 'read' : audience.every(got) ? 'delivered' : 'sent'
  }
  const others = Object.keys(receipts).filter((id) => id !== message.authorId)
  return others.some(read) ? 'read' : others.some(got) ? 'delivered' : 'sent'
}

/** "Read by Ana, Ben. Delivered to Cat." */
export function statusDetail(message: OwnMessage, members: Person[], receipts: Receipts): string {
  if (message.pending) return 'Waiting to send'
  const read: string[] = []
  const got: string[] = []
  for (const m of members) {
    const r = m.memberId === message.authorId ? undefined : receipts[m.memberId]
    if (!r) continue
    if (r.read >= message.createdAt) read.push(m.name)
    else if (r.delivered >= message.createdAt) got.push(m.name)
  }
  const parts = [
    ...(read.length > 0 ? [`Read by ${read.join(', ')}.`] : []),
    ...(got.length > 0 ? [`Delivered to ${got.join(', ')}.`] : []),
  ]
  return parts.length > 0 ? parts.join(' ') : 'Sent'
}
