/** What the toolbar needs from whichever editor (Monaco or CodeMirror) is showing. */
export interface EditorHandle {
  /** The tab the editor shows. */
  tabId: string
  /** The selected text, or '' if nothing is selected. */
  getSelectedText(): string
  focus(): void
  lineCount(): number
  /** Scrolls to a line (1-based), puts the cursor at its start and (unless `focus` is false) focuses the editor. */
  revealLine(line: number, focus?: boolean): void
}

let current: EditorHandle | null = null

export function setActiveEditor(handle: EditorHandle | null): void {
  current = handle
}

export function getActiveEditor(): EditorHandle | null {
  return current
}

type TopLineListener = (line: number) => void
const topLineListeners = new Map<string, Set<TopLineListener>>()

/** The editor of `tabId` scrolled: `line` (1-based) is now its first visible line. */
export function emitTopLine(tabId: string, line: number): void {
  for (const fn of topLineListeners.get(tabId) ?? []) fn(line)
}

/** Follows the first visible line of `tabId`'s editor (the Markdown preview scrolls with it). */
export function onTopLine(tabId: string, fn: TopLineListener): () => void {
  let set = topLineListeners.get(tabId)
  if (!set) {
    set = new Set()
    topLineListeners.set(tabId, set)
  }
  set.add(fn)
  return () => {
    set.delete(fn)
    if (set.size === 0) topLineListeners.delete(tabId)
  }
}

let pendingReveal = 0

/**
 * Shows `line` of a tab once its editor is on screen and its text has loaded (switching tabs mounts
 * a new editor, and the text arrives a moment later). Gives up after a few seconds.
 *
 * The editor only takes the focus if nothing else did meanwhile: someone who has moved on (to the
 * next new-file name box, the chat, the terminal) keeps typing where they are.
 */
export function revealWhenReady(tabId: string, line: number): void {
  const ticket = ++pendingReveal
  const deadline = Date.now() + 4000
  let focusMoved = false
  const onFocusIn = (e: FocusEvent) => {
    if (!isInEditor(e.target)) focusMoved = true
  }
  document.addEventListener('focusin', onFocusIn, true)
  const done = () => {
    document.removeEventListener('focusin', onFocusIn, true)
  }
  const attempt = () => {
    if (ticket !== pendingReveal) {
      done()
      return
    }
    const editor = current
    if (editor?.tabId === tabId && editor.lineCount() >= line) {
      done()
      editor.revealLine(line, !focusMoved)
      return
    }
    if (Date.now() < deadline) setTimeout(attempt, 50)
    else done()
  }
  attempt()
}

function isInEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.monaco-editor, .cm-editor') !== null
}
