import { create } from 'zustand'
import { session } from '@/lib/storage'

export type SideView = 'explorer' | 'people' | 'settings'
export type MobileView = 'code' | 'chat' | 'people' | 'more' | 'terminal'

interface UiState {
  shareOpen: boolean
  paletteOpen: boolean
  /** The "Leave this room?" confirmation is on screen. */
  leaveConfirmOpen: boolean
  /** The terminal panel is on screen. */
  terminalOpen: boolean
  /** The chat is on screen (desktop panel open, or the mobile Chat view). */
  chatShown: boolean
  /** The notification list (the status bar bell's popover) is open. */
  notificationsOpen: boolean
  /** A page the app should go to (asked for by code outside React, e.g. an accepted invite). */
  navigateTo: string | null
  /** Chat mode is on screen. */
  chatModeShown: boolean
  /** The room chat mode was exited in: it stays out of it for this visit (see lib/chatMode.ts). */
  chatModeExited: string | null
  /** The chat picture shown large, by its message id. */
  viewing: string | null
  /** The view the phone layout opens with next (after leaving chat mode); null for Code. */
  startView: MobileView | null
}

/** Room-wide UI state shared by the activity bar, the command palette and the mobile bar. */
export const useUi = create<UiState>(() => ({
  shareOpen: false,
  paletteOpen: false,
  leaveConfirmOpen: false,
  terminalOpen: false,
  chatShown: false,
  notificationsOpen: false,
  navigateTo: null,
  chatModeShown: false,
  chatModeExited: session.get('chatModeExited'),
  viewing: null,
  startView: null,
}))

export function requestNavigation(path: string): void {
  useUi.setState({ navigateTo: path })
}

export function setShareOpen(open: boolean): void {
  useUi.setState({ shareOpen: open })
}

export function setPaletteOpen(open: boolean): void {
  useUi.setState({ paletteOpen: open })
}

/** Opens (or closes) the "Leave this room?" confirmation; leaving happens only if it is accepted. */
export function setLeaveConfirmOpen(open: boolean): void {
  useUi.setState({ leaveConfirmOpen: open })
}

/** Reported by the shell on screen when its terminal panel opens or closes. */
export function setTerminalShown(open: boolean): void {
  if (useUi.getState().terminalOpen !== open) useUi.setState({ terminalOpen: open })
}

export function setNotificationsOpen(open: boolean): void {
  useUi.setState({ notificationsOpen: open })
}

/** Reported by the shell on screen when its chat appears or disappears. */
export function setChatShown(open: boolean): void {
  if (useUi.getState().chatShown !== open) useUi.setState({ chatShown: open })
}

/**
 * Layout actions. The shell on screen (desktop or mobile) registers its own implementations, so
 * commands and shortcuts work the same on both.
 */
export interface ShellActions {
  toggleChat: () => void
  toggleSideBar: () => void
  showView: (view: SideView) => void
  /** Shows the chat if hidden and puts the cursor in its input. */
  focusChat: () => void
  /** Opens (true), closes (false) or toggles (no argument) the terminal; opening focuses it. */
  toggleTerminal: (open?: boolean) => void
}

const noop = () => undefined
const NOOPS: ShellActions = {
  toggleChat: noop,
  toggleSideBar: noop,
  showView: noop,
  focusChat: noop,
  toggleTerminal: noop,
}
export const shell: ShellActions = { ...NOOPS }

export function registerShell(actions: ShellActions): () => void {
  Object.assign(shell, actions)
  return () => {
    Object.assign(shell, NOOPS)
  }
}

/** Puts the cursor in the chat input once it is on screen. */
export function focusChatInput(): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLTextAreaElement>('[data-testid=chat-input]')?.focus()
  })
}
