/** What the toolbar needs from whichever editor (Monaco or CodeMirror) is showing. */
export interface EditorHandle {
  /** The tab the editor shows. */
  tabId: string
  /** The selected text, or '' if nothing is selected. */
  getSelectedText(): string
  focus(): void
  lineCount(): number
  /** Scrolls to a line (1-based), puts the cursor at its start and focuses the editor. */
  revealLine(line: number): void
}

let current: EditorHandle | null = null

export function setActiveEditor(handle: EditorHandle | null): void {
  current = handle
}

export function getActiveEditor(): EditorHandle | null {
  return current
}

let pendingReveal = 0

/**
 * Shows `line` of a tab once its editor is on screen and its text has loaded (switching tabs mounts
 * a new editor, and the text arrives a moment later). Gives up after a few seconds.
 */
export function revealWhenReady(tabId: string, line: number): void {
  const ticket = ++pendingReveal
  const deadline = Date.now() + 4000
  const attempt = () => {
    if (ticket !== pendingReveal) return
    const editor = current
    if (editor?.tabId === tabId && editor.lineCount() >= line) {
      editor.revealLine(line)
      return
    }
    if (Date.now() < deadline) setTimeout(attempt, 50)
  }
  attempt()
}
