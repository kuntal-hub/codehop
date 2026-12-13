import type { TabMeta } from '@codeshare/shared'

// ---------------------------------------------------------------------------
// Permissions (mirrors the server's rules; the server stays authoritative)
// ---------------------------------------------------------------------------

export interface TabPermissions {
  isOwner: boolean
  isHost: boolean
  locked: boolean
  /** May type into the tab. */
  canEdit: boolean
  canRename: boolean
  canClose: boolean
  canLock: boolean
  canUnlock: boolean
}

export function tabPermissions(
  tab: TabMeta,
  you: string | undefined,
  hostId: string | undefined,
): TabPermissions {
  const isOwner = tab.ownerId === you
  const isHost = you !== undefined && hostId === you
  const locked = tab.lockedBy !== undefined
  return {
    isOwner,
    isHost,
    locked,
    canEdit: !locked || isOwner,
    canRename: !locked || isOwner || isHost,
    canClose: isOwner || isHost,
    canLock: isOwner && !locked,
    canUnlock: locked && (isOwner || isHost),
  }
}
