import type { InviteStatus } from '@codeshare/shared'
import { create } from 'zustand'

export interface SentInvite {
  status: InviteStatus
  /** While pending. */
  expiresAt?: number
}

interface InvitesState {
  /** Host only: invitations sent from the current room, by the invited person's public id. */
  sent: Record<string, SentInvite>
}

export const useInvites = create<InvitesState>(() => ({ sent: {} }))

export function setSentInvite(publicId: string, invite: SentInvite): void {
  useInvites.setState((s) => ({ sent: { ...s.sent, [publicId]: invite } }))
}

export function resetSentInvites(): void {
  useInvites.setState({ sent: {} })
}
