import type { JoinRequestView, RoomSettings } from '@codehop/shared'
import { toast } from 'sonner'
import { useConnection } from '@/store/connection'
import { useRoom } from '@/store/room'
import { shell } from '@/store/ui'
import { control } from './connection'
import { dismissNotification, notify } from './notifications/notify'

/*
 * Host actions (§6). The server checks every one of them; the UI only hides what can't work.
 */

function whenConnected(send: () => void): void {
  if (useConnection.getState().status !== 'connected') {
    toast.error("You're offline. Try again once you're reconnected.")
    return
  }
  send()
}

export function approveRequest(requestId: string): void {
  whenConnected(() => {
    control.send({ type: 'admin:approve', requestId })
  })
}

export function denyRequest(requestId: string): void {
  whenConnected(() => {
    control.send({ type: 'admin:deny', requestId })
  })
}

export function removeMember(memberId: string, blockIp: boolean): void {
  whenConnected(() => {
    control.send({ type: 'admin:remove', memberId, blockIp })
  })
}

export function makeHost(memberId: string): void {
  whenConnected(() => {
    control.send({ type: 'admin:transfer-host', memberId })
  })
}

export function updateSettings(settings: Partial<RoomSettings>): void {
  whenConnected(() => {
    control.send({ type: 'admin:update-settings', settings })
  })
}

export function deleteRoom(): void {
  whenConnected(() => {
    control.send({ type: 'admin:delete-room' })
  })
}

// ---------------------------------------------------------------------------
// Join requests as the host sees them
// ---------------------------------------------------------------------------

function requestToast(req: JoinRequestView): void {
  notify({
    kind: 'join-request',
    title: `${req.name} wants to join`,
    key: `join-${req.requestId}`,
    urgent: true,
    body: `${req.deviceLabel} · ${req.ip}`,
    durationMs: Math.max(1000, req.expiresAt - Date.now()),
    open: () => {
      shell.showView('people')
    },
    action: {
      label: 'Approve',
      onClick: () => {
        approveRequest(req.requestId)
      },
    },
    cancel: {
      label: 'Deny',
      onClick: () => {
        denyRequest(req.requestId)
      },
    },
  })
}

export function onJoinRequest(req: JoinRequestView): void {
  useRoom.setState((s) => ({
    joinRequests: [...s.joinRequests.filter((r) => r.requestId !== req.requestId), req],
  }))
  requestToast(req)
}

export function onJoinRequestResolved(requestId: string): void {
  useRoom.setState((s) => ({
    joinRequests: s.joinRequests.filter((r) => r.requestId !== requestId),
  }))
  dismissNotification(`join-${requestId}`)
}

/** Replaces the whole list (joining as host, or becoming host). */
export function setJoinRequests(requests: JoinRequestView[]): void {
  for (const r of useRoom.getState().joinRequests) dismissNotification(`join-${r.requestId}`)
  useRoom.setState({ joinRequests: requests })
  for (const r of requests) requestToast(r)
}
