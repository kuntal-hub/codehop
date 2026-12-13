/** What the toolbar needs from whichever editor (Monaco or CodeMirror) is showing. */
export interface EditorHandle {
  /** The selected text, or '' if nothing is selected. */
  getSelectedText(): string
  focus(): void
}

let current: EditorHandle | null = null

export function setActiveEditor(handle: EditorHandle | null): void {
  current = handle
}

export function getActiveEditor(): EditorHandle | null {
  return current
}
