import { canExport } from '@codehop/shared'
import { useRoom } from '@/store/room'
import { useWorkspace } from '@/store/workspace'

/**
 * Whether the user may export: the export policy lets them export the room (the host always may),
 * and in solo the tabs are theirs alone, so always.
 */
export function useCanExport(): boolean {
  const solo = useWorkspace((s) => s.mode === 'solo')
  const inRoom = useRoom((s) =>
    s.info
      ? canExport(s.info.settings.exportPolicy, s.info.you, s.info.viewerRole === 'host')
      : false,
  )
  return solo || inRoom
}
