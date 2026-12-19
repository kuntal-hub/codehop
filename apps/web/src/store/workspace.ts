import { create } from 'zustand'

/** `room`: tabs live on the server and are shared. `solo`: tabs live on this device (`/solo`). */
export type WorkspaceMode = 'room' | 'solo'

export const useWorkspace = create<{ mode: WorkspaceMode }>(() => ({ mode: 'room' }))

export function isSolo(): boolean {
  return useWorkspace.getState().mode === 'solo'
}
