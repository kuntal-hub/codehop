import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import type { LocalFileLike } from '@/lib/tabs/openFiles'
import { openLocalFiles } from '@/lib/tabs/tabActions'

/** Only drags that carry files from the computer (not text, not tabs). */
function carriesFiles(e: DragEvent): boolean {
  return e.dataTransfer.types.includes('Files')
}

/** The dropped files, with dropped folders marked so they can be reported as skipped. */
function droppedFiles(data: DataTransfer): LocalFileLike[] {
  const list: LocalFileLike[] = []
  for (const item of data.items) {
    if (item.kind !== 'file') continue
    const entry = item.webkitGetAsEntry()
    const file = item.getAsFile()
    if (entry?.isDirectory === true) {
      list.push({
        name: entry.name,
        size: 0,
        folder: true,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    } else if (file) {
      list.push(file)
    }
  }
  return list
}

/**
 * Lets files be dropped anywhere on the editor to open them as tabs. The handlers run in the
 * capture phase and stop file drags there, so Monaco/CodeMirror never insert a dropped file.
 */
export function FileDropZone({ children }: { children: ReactNode }) {
  const [over, setOver] = useState(false)
  // dragenter/dragleave fire for every child crossed: count them so the overlay doesn't flicker.
  const depth = useRef(0)

  // Outside the zone, a dropped file would replace the app (the browser opens it), leaving the
  // room: refuse such drops everywhere else on the page.
  useEffect(() => {
    const refuse = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || e.dataTransfer?.types.includes('Files') !== true) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', refuse)
    window.addEventListener('drop', refuse)
    return () => {
      window.removeEventListener('dragover', refuse)
      window.removeEventListener('drop', refuse)
    }
  }, [])

  const claim = (e: DragEvent) => {
    if (!carriesFiles(e)) return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }

  return (
    <div
      className="relative h-full"
      onDragEnterCapture={(e) => {
        if (!claim(e)) return
        depth.current += 1
        setOver(true)
      }}
      onDragOverCapture={(e) => {
        if (claim(e)) e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeaveCapture={(e) => {
        if (!claim(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDropCapture={(e) => {
        if (!claim(e)) return
        depth.current = 0
        setOver(false)
        void openLocalFiles(droppedFiles(e.dataTransfer))
      }}
    >
      {children}
      {over && (
        <div
          className="border-focus bg-editor text-fg-strong pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 border-2 border-dashed opacity-90"
          data-testid="file-drop-overlay"
        >
          <Codicon name="folder-opened" className="text-3xl!" />
          <p className="text-sm">Drop files to open them as tabs</p>
        </div>
      )}
    </div>
  )
}
