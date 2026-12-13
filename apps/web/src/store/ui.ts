import { create } from 'zustand'

export type SideView = 'explorer' | 'people' | 'settings'
export type MobileView = 'code' | 'chat' | 'people' | 'more'

interface UiState {
  shareOpen: boolean
  paletteOpen: boolean
}

/** Room-wide UI state shared by the activity bar, the command palette and the mobile bar. */
export const useUi = create<UiState>(() => ({ shareOpen: false, paletteOpen: false }))

export function setShareOpen(open: boolean): void {
  useUi.setState({ shareOpen: open })
}

export function setPaletteOpen(open: boolean): void {
  useUi.setState({ paletteOpen: open })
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
}

const noop = () => undefined
export const shell: ShellActions = {
  toggleChat: noop,
  toggleSideBar: noop,
  showView: noop,
  focusChat: noop,
}

export function registerShell(actions: ShellActions): () => void {
  Object.assign(shell, actions)
  return () => {
    Object.assign(shell, { toggleChat: noop, toggleSideBar: noop, showView: noop, focusChat: noop })
  }
}

/** Puts the cursor in the chat input once it is on screen. */
export function focusChatInput(): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLTextAreaElement>('[data-testid=chat-input]')?.focus()
  })
}
