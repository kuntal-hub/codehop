import { canExport } from '@codeshare/shared'
import { useRoom } from '@/store/room'

/** Whether the export policy lets the current user export the room (the host always may). */
export function useCanExport(): boolean {
  return useRoom((s) =>
    s.info
      ? canExport(s.info.settings.exportPolicy, s.info.you, s.info.viewerRole === 'host')
      : false,
  )
}
