import type { ServerMessageOf } from '@codehop/shared'
import { toast } from 'sonner'
import { useConnection } from '@/store/connection'
import { setSentInvite } from '@/store/invites'
import { usePeople } from '@/store/people'
import { usePresence } from '@/store/presence'
import { useRoom } from '@/store/room'
import { shell } from '@/store/ui'
import { control } from './connection'
import { dismissNotification, notify } from './notifications/notify'

/*
 * Host invitations (step 3 of "your people"). The host invites people who are online; they get a
 * toast with Join / Decline. Joining needs no approval, and the room code is only learned on
 * joining.
 */

/**
 * A join we started without knowing the room code (accepting an invitation, or joining the room
 * one of our people hosts), until its `room:joined` or `room:waiting` tells us the code.
 */
let pendingJoin: 'invite' | 'person' | null = null

function connected(): boolean {
  if (useConnection.getState().status === 'connected') return true
  toast.error("You're offline. Try again once you're reconnected.")
  return false
}

export function sendInvite(publicId: string): void {
  if (connected()) control.send({ type: 'invite:send', to: publicId })
}

export function acceptInvite(inviteId: string): void {
  if (connected() && control.send({ type: 'invite:accept', inviteId })) pendingJoin = 'invite'
}

export function declineInvite(inviteId: string): void {
  control.send({ type: 'invite:decline', inviteId })
}

/** Joins the room one of our people hosts (their room's join mode applies). */
export function joinPerson(publicId: string): void {
  if (connected() && control.send({ type: 'room:join-person', publicId })) pendingJoin = 'person'
}

/**
 * Whether the room we just joined (or are waiting for) came from an invitation or from one of
 * our people, so the app should go there. Forgets it.
 */
export function takePendingJoin(): boolean {
  const was = pendingJoin !== null
  pendingJoin = null
  return was
}

/** Whether an invite or a person's room accepted here is still on its way (read-only). */
export function hasPendingJoin(): boolean {
  return pendingJoin !== null
}

/** That join failed (the server said why, in a toast). */
export function onPendingJoinFailed(): void {
  pendingJoin = null
}

export function onInviteReceived(msg: ServerMessageOf<'invite:received'>): void {
  const inRoom = useRoom.getState().info !== null
  notify({
    kind: 'invite',
    title: `${msg.fromName} invited you to a room`,
    key: `invite-${msg.inviteId}`,
    urgent: true,
    ...(inRoom ? { body: 'Joining leaves the room you’re in now.' } : {}),
    durationMs: Math.max(1000, msg.expiresAt - Date.now()),
    action: {
      label: 'Join',
      onClick: () => {
        acceptInvite(msg.inviteId)
      },
    },
    cancel: {
      label: 'Decline',
      onClick: () => {
        declineInvite(msg.inviteId)
      },
    },
  })
}

export function onInviteCancelled(inviteId: string): void {
  dismissNotification(`invite-${inviteId}`)
}

export function onInviteStatus(msg: ServerMessageOf<'invite:status'>): void {
  setSentInvite(msg.to, {
    status: msg.status,
    ...(msg.expiresAt !== undefined ? { expiresAt: msg.expiresAt } : {}),
  })
}

/** How many of your people are online now (in a room or not). */
export function onlinePeopleCount(): number {
  const { byId } = usePresence.getState()
  return usePeople.getState().people.filter((p) => {
    const s = byId[p.publicId]?.status
    return s === 'online' || s === 'in-room'
  }).length
}

/** After creating a room: point the host at the people they could invite. */
export function suggestInvites(): void {
  const n = onlinePeopleCount()
  if (n === 0) return
  notify({
    kind: 'people',
    title: `${String(n)} of your people ${n === 1 ? 'is' : 'are'} online`,
    key: 'invite-suggestion',
    body: 'Invite them to this room.',
    system: false,
    open: () => {
      shell.showView('people')
    },
    action: {
      label: 'Invite',
      onClick: () => {
        shell.showView('people')
      },
    },
  })
}
