import { create } from 'zustand'

/** A download as its card shows it. */
export interface DownloadState {
  /**
   * `waiting`: asked for, not started yet (queued here or at the sender); `connecting`: the sender
   * answered; `receiving`: bytes arriving; `done`: verified and saved; `failed`: see `error`.
   */
  status: 'waiting' | 'connecting' | 'receiving' | 'done' | 'failed'
  received: number
  size: number
  /** Going through Codehop's server (end-to-end encrypted) instead of browser to browser. */
  relayed: boolean
  error?: string
}

interface FileTransfersState {
  /** By file message id: this page's latest download of that file. */
  downloads: Record<string, DownloadState>
  /** By file message id: how many downloads of it this page is serving now. */
  uploads: Record<string, number>
  /** By file message id: a URL of the picture, video or sound this page has, to show it. */
  media: Record<string, string>
}

export const useFileTransfers = create<FileTransfersState>(() => ({
  downloads: {},
  uploads: {},
  media: {},
}))
