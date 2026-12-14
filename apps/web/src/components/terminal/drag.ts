import type { DragEvent } from 'react'
import { joinSession, setActiveSession, useTerminal } from '@/store/terminal'

/*
 * Dragging a terminal's tab: onto another tab to reorder, or onto the terminal area to split.
 */

const DRAG_TYPE = 'application/x-codeshare-terminal'

/** The session being dragged (dataTransfer can't be read during dragover). */
let dragged: string | null = null

export function startTerminalDrag(e: DragEvent, id: string): void {
  dragged = id
  e.dataTransfer.setData(DRAG_TYPE, id)
  e.dataTransfer.effectAllowed = 'move'
}

export function draggedTerminal(e: DragEvent): string | null {
  return e.dataTransfer.types.includes(DRAG_TYPE) ? dragged : null
}

export function endTerminalDrag(): void {
  dragged = null
}

/** Drop on the terminal area: the dragged terminal joins the shown split. */
export function dropIntoSplit(e: DragEvent): void {
  const id = draggedTerminal(e)
  const target = useTerminal.getState().activeId
  endTerminalDrag()
  if (id === null || target === null || id === target) return
  e.preventDefault()
  if (joinSession(id, target)) setActiveSession(id)
}
