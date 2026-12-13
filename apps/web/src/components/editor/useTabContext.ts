import type { TabMeta } from '@codeshare/shared'
import { tabPermissions, type TabPermissions } from '@/lib/tabs/permissions'
import { useRoom } from '@/store/room'

/** Permissions for a tab plus a display name for its owner. */
export function useTabContext(tab: TabMeta): TabPermissions & { ownerName: string } {
  const info = useRoom((s) => s.info)
  const ownerName = useRoom(
    (s) => s.members.find((m) => m.memberId === tab.ownerId)?.name ?? 'a former member',
  )
  return {
    ...tabPermissions(tab, info?.you, info?.hostMemberId),
    ownerName: tab.ownerId === info?.you ? 'you' : ownerName,
  }
}
