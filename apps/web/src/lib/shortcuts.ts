/*
 * Global shortcuts (§12). Digits match the physical key (`code`), so Alt+1 still works where
 * Option+1 types a character (Mac). Letters match either the character (`key`) or the key's
 * position, so they work on any keyboard layout.
 */

export type Shortcut =
  | { id: 'palette' }
  | { id: 'copyLastMessage' }
  | { id: 'focusChat' }
  | { id: 'switchTab'; index: number }
  | { id: 'toggleTerminal' }
  | { id: 'newTerminal' }
  | { id: 'toggleWordWrap' }
  | { id: 'openFile' }
  | { id: 'togglePreview' }

export interface KeyLike {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function isMacPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform ?? navigator.platform
  return /mac|iphone|ipad|ipod/i.test(platform)
}

function isLetter(e: KeyLike, letter: string): boolean {
  return e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`
}

/** The letter typed, or, when the layout types no Latin letter there, the letter's key. */
function isLatinLetterOrPosition(e: KeyLike, letter: string): boolean {
  const typed = e.key.toLowerCase()
  if (/^[a-z]$/.test(typed)) return typed === letter
  return e.code === `Key${letter.toUpperCase()}`
}

export function matchShortcut(e: KeyLike, mac: boolean): Shortcut | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  const noMod = !e.ctrlKey && !e.metaKey

  // Command palette: Ctrl/Cmd+Shift+P, or F1 as in VS Code (Firefox keeps Ctrl+Shift+P).
  if (e.key === 'F1' && noMod && !e.altKey && !e.shiftKey) return { id: 'palette' }
  if (mod && e.shiftKey && !e.altKey && isLetter(e, 'p')) return { id: 'palette' }

  // Copy last message: Ctrl/Cmd+Shift+C, or Alt+Shift+C (Chrome keeps Ctrl+Shift+C for DevTools).
  if (mod && e.shiftKey && !e.altKey && isLetter(e, 'c')) return { id: 'copyLastMessage' }
  if (noMod && e.altKey && e.shiftKey && e.code === 'KeyC') return { id: 'copyLastMessage' }

  // Markdown preview: Ctrl/Cmd+Shift+V, as in VS Code. The caller lets it through as the browser's
  // paste-as-plain-text when the active tab isn't Markdown.
  if (mod && e.shiftKey && !e.altKey && isLetter(e, 'v')) return { id: 'togglePreview' }

  // Focus chat: Ctrl/Cmd+K.
  if (mod && !e.shiftKey && !e.altKey && isLetter(e, 'k')) return { id: 'focusChat' }

  // Open files from the computer: Ctrl/Cmd+O (instead of the browser's own Open). The key's
  // position counts only on non-Latin layouts: on Dvorak that key is R, and Ctrl+R must reload.
  if (mod && !e.shiftKey && !e.altKey && isLatinLetterOrPosition(e, 'o')) return { id: 'openFile' }

  // Terminal: Ctrl+` on every platform, as in VS Code (physical key, so any layout works).
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') {
    return { id: e.shiftKey ? 'newTerminal' : 'toggleTerminal' }
  }

  if (noMod && e.altKey && !e.shiftKey) {
    // Switch tabs: Alt+1…9 (physical digit keys, so it works with Option on a Mac).
    const digit = /^Digit([1-9])$/.exec(e.code)
    if (digit) return { id: 'switchTab', index: Number(digit[1]) - 1 }
    // Word wrap: Alt+Z, as in VS Code (Option+Z types Ω on a Mac, so the key position counts).
    if (isLetter(e, 'z')) return { id: 'toggleWordWrap' }
  }
  return null
}

/** How a shortcut is written in menus. */
export function shortcutLabel(id: Shortcut['id'], mac: boolean): string {
  const mod = mac ? '⌘' : 'Ctrl+'
  const shift = mac ? '⇧' : 'Shift+'
  const alt = mac ? '⌥' : 'Alt+'
  switch (id) {
    case 'palette':
      return `${mod}${shift}P`
    case 'copyLastMessage':
      return `${mod}${shift}C`
    case 'focusChat':
      return `${mod}K`
    case 'switchTab':
      return `${alt}1…9`
    case 'toggleTerminal':
      return mac ? '⌃`' : 'Ctrl+`'
    case 'newTerminal':
      return mac ? '⌃⇧`' : 'Ctrl+Shift+`'
    case 'toggleWordWrap':
      return `${alt}Z`
    case 'openFile':
      return `${mod}O`
    case 'togglePreview':
      return `${mod}${shift}V`
  }
}
