import { create } from 'zustand'
import type { ConnectionStatus } from '@/lib/control/ControlClient'

interface ConnectionState {
  status: ConnectionStatus
  /** When the current status began (for elapsed-time display). */
  since: number
  bootId: string | null
}

export const useConnection = create<ConnectionState>(() => ({
  status: 'connecting',
  since: Date.now(),
  bootId: null,
}))
