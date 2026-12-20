import { describe, expect, it } from 'vitest'
import { matchShortcut, shortcutLabel, type KeyLike } from './shortcuts'

const key = (k: Partial<KeyLike> & { key: string; code: string }): KeyLike => ({
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...k,
})

describe('matchShortcut', () => {
  it('opens the palette with Ctrl+Shift+P (Cmd on a Mac) or F1', () => {
    expect(
      matchShortcut(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }), false),
    ).toEqual({ id: 'palette' })
    expect(
      matchShortcut(key({ key: 'p', code: 'KeyP', metaKey: true, shiftKey: true }), true),
    ).toEqual({ id: 'palette' })
    expect(matchShortcut(key({ key: 'F1', code: 'F1' }), false)).toEqual({ id: 'palette' })
    // Cmd on Windows (the Windows key) and Ctrl on a Mac don't count.
    expect(
      matchShortcut(key({ key: 'P', code: 'KeyP', metaKey: true, shiftKey: true }), false),
    ).toBeNull()
    expect(
      matchShortcut(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }), true),
    ).toBeNull()
  })

  it('copies the last message with Ctrl/Cmd+Shift+C or Alt+Shift+C', () => {
    expect(
      matchShortcut(key({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true }), false),
    ).toEqual({ id: 'copyLastMessage' })
    expect(
      matchShortcut(key({ key: 'Ç', code: 'KeyC', altKey: true, shiftKey: true }), true),
    ).toEqual({ id: 'copyLastMessage' })
    // Plain Ctrl+C stays a normal copy.
    expect(matchShortcut(key({ key: 'c', code: 'KeyC', ctrlKey: true }), false)).toBeNull()
  })

  it('focuses chat with Ctrl/Cmd+K, on any keyboard layout', () => {
    expect(matchShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), false)).toEqual({
      id: 'focusChat',
    })
    // Dvorak: the K character sits on another key.
    expect(matchShortcut(key({ key: 'k', code: 'KeyV', metaKey: true }), true)).toEqual({
      id: 'focusChat',
    })
    expect(
      matchShortcut(key({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }), false),
    ).toBeNull()
  })

  it('switches tabs with Alt+1…9 by physical key (Option+1 types ¡ on a Mac)', () => {
    expect(matchShortcut(key({ key: '¡', code: 'Digit1', altKey: true }), true)).toEqual({
      id: 'switchTab',
      index: 0,
    })
    expect(matchShortcut(key({ key: '9', code: 'Digit9', altKey: true }), false)).toEqual({
      id: 'switchTab',
      index: 8,
    })
    expect(matchShortcut(key({ key: '0', code: 'Digit0', altKey: true }), false)).toBeNull()
    // AltGr (Ctrl+Alt on Windows) types characters; leave it alone.
    expect(
      matchShortcut(key({ key: '@', code: 'Digit2', altKey: true, ctrlKey: true }), false),
    ).toBeNull()
  })

  it('toggles the terminal with Ctrl+` on every platform', () => {
    expect(matchShortcut(key({ key: '`', code: 'Backquote', ctrlKey: true }), false)).toEqual({
      id: 'toggleTerminal',
    })
    expect(matchShortcut(key({ key: '`', code: 'Backquote', ctrlKey: true }), true)).toEqual({
      id: 'toggleTerminal',
    })
    // Layouts where the key types another character still match by position.
    expect(matchShortcut(key({ key: '²', code: 'Backquote', ctrlKey: true }), false)).toEqual({
      id: 'toggleTerminal',
    })
    expect(matchShortcut(key({ key: '`', code: 'Backquote', metaKey: true }), true)).toBeNull()
    expect(matchShortcut(key({ key: '`', code: 'Backquote' }), false)).toBeNull()
  })

  it('opens a new terminal with Ctrl+Shift+`', () => {
    expect(
      matchShortcut(key({ key: '~', code: 'Backquote', ctrlKey: true, shiftKey: true }), false),
    ).toEqual({ id: 'newTerminal' })
    expect(
      matchShortcut(key({ key: '~', code: 'Backquote', ctrlKey: true, shiftKey: true }), true),
    ).toEqual({ id: 'newTerminal' })
    expect(
      matchShortcut(key({ key: '~', code: 'Backquote', ctrlKey: true, altKey: true }), false),
    ).toBeNull()
  })

  it('toggles word wrap with Alt+Z (Option+Z on a Mac)', () => {
    expect(matchShortcut(key({ key: 'z', code: 'KeyZ', altKey: true }), false)).toEqual({
      id: 'toggleWordWrap',
    })
    expect(matchShortcut(key({ key: 'Ω', code: 'KeyZ', altKey: true }), true)).toEqual({
      id: 'toggleWordWrap',
    })
    expect(
      matchShortcut(key({ key: 'Z', code: 'KeyZ', altKey: true, shiftKey: true }), false),
    ).toBeNull()
    expect(
      matchShortcut(key({ key: 'z', code: 'KeyZ', altKey: true, ctrlKey: true }), false),
    ).toBeNull()
  })

  it('opens files with Ctrl/Cmd+O on any layout', () => {
    expect(matchShortcut(key({ key: 'o', code: 'KeyO', ctrlKey: true }), false)).toEqual({
      id: 'openFile',
    })
    // Dvorak: the O character sits on another key.
    expect(matchShortcut(key({ key: 'o', code: 'KeyS', metaKey: true }), true)).toEqual({
      id: 'openFile',
    })
    expect(
      matchShortcut(key({ key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true }), false),
    ).toBeNull()
    expect(
      matchShortcut(key({ key: 'o', code: 'KeyO', ctrlKey: true, altKey: true }), false),
    ).toBeNull()
    // A non-Latin layout (Russian: щ on the O key) still matches by position…
    expect(matchShortcut(key({ key: 'щ', code: 'KeyO', ctrlKey: true }), false)).toEqual({
      id: 'openFile',
    })
    // …but a Latin layout's other letter on that key keeps its own meaning (Dvorak Ctrl+R reloads).
    expect(matchShortcut(key({ key: 'r', code: 'KeyO', ctrlKey: true }), false)).toBeNull()
    expect(shortcutLabel('openFile', false)).toBe('Ctrl+O')
    expect(shortcutLabel('openFile', true)).toBe('⌘O')
  })

  it('ignores ordinary typing', () => {
    expect(matchShortcut(key({ key: 'a', code: 'KeyA' }), false)).toBeNull()
    expect(matchShortcut(key({ key: 'Enter', code: 'Enter', ctrlKey: true }), false)).toBeNull()
  })

  it('toggles the Markdown preview with Ctrl/Cmd+Shift+V', () => {
    expect(
      matchShortcut(key({ key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true }), false),
    ).toEqual({ id: 'togglePreview' })
    expect(
      matchShortcut(key({ key: 'v', code: 'KeyV', metaKey: true, shiftKey: true }), true),
    ).toEqual({ id: 'togglePreview' })
    // Plain paste stays a paste.
    expect(matchShortcut(key({ key: 'v', code: 'KeyV', ctrlKey: true }), false)).toBeNull()
    expect(shortcutLabel('togglePreview', false)).toBe('Ctrl+Shift+V')
    expect(shortcutLabel('togglePreview', true)).toBe('⌘⇧V')
  })
})

describe('shortcutLabel', () => {
  it('uses the platform’s modifier names', () => {
    expect(shortcutLabel('palette', false)).toBe('Ctrl+Shift+P')
    expect(shortcutLabel('palette', true)).toBe('⌘⇧P')
    expect(shortcutLabel('switchTab', false)).toBe('Alt+1…9')
    expect(shortcutLabel('toggleWordWrap', false)).toBe('Alt+Z')
    expect(shortcutLabel('toggleWordWrap', true)).toBe('⌥Z')
  })
})
