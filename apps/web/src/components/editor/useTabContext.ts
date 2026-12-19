import type { TabMeta } from '@codehop/shared'
import { SOLO_OWNER_ID } from '@/lib/solo/soloMeta'
import { tabPermissions, type TabPermissions } from '@/lib/tabs/permissions'
import { useRoom } from '@/store/room'
import { useWorkspace } from '@/store/workspace'

/** Permissions for a tab plus a display name for its owner. */
export function useTabContext(tab: TabMeta): TabPermissions & { ownerName: string } {
  const solo = useWorkspace((s) => s.mode === 'solo')
  const info = useRoom((s) => s.info)
  const ownerName = useRoom(
    (s) => s.members.find((m) => m.memberId === tab.ownerId)?.name ?? 'a former member',
  )
  // Every solo tab is yours.
  if (solo) return { ...tabPermissions(tab, SOLO_OWNER_ID, SOLO_OWNER_ID), ownerName: 'you' }
  return {
    ...tabPermissions(tab, info?.you, info?.hostMemberId),
    ownerName: tab.ownerId === info?.you ? 'you' : ownerName,
  }
}
