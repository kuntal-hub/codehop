import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { FILES_INSECURE_MESSAGE, shareFiles } from '@/lib/chat/chatActions'
import { enterChatMode } from '@/lib/chatMode'
import { canShareFiles } from '@/lib/files/secure'
import { MOBILE_QUERY, useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useFileTransfers } from '@/store/fileTransfers'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { onlineCount } from '@/store/roomModel'
import { Composer } from './Composer'
import { MessageList } from './MessageList'
import { TypingIndicator } from './TypingIndicator'

function AutoCopyToggle() {
  const autoCopy = usePrefs((s) => s.autoCopy)
  const setAutoCopy = usePrefs((s) => s.setAutoCopy)
  return (
    <Tooltip
      content={autoCopy ? 'Auto-copy new messages: on' : 'Auto-copy new messages: off'}
      side="bottom"
    >
      <button
        type="button"
        aria-label="Auto-copy new messages"
        aria-pressed={autoCopy}
        data-testid="auto-copy-toggle"
        onClick={() => {
          setAutoCopy(!autoCopy)
        }}
        className={cn(
          'hover:bg-list-hover flex size-6 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:size-9',
          autoCopy ? 'text-fg-strong bg-list-active' : 'text-muted',
        )}
      >
        <Codicon name="copy" />
      </button>
    </Tooltip>
  )
}

/** Phones: turns the room into a full-screen chat (also in Settings). */
function ChatModeButton() {
  const mobile = useMediaQuery(MOBILE_QUERY)
  if (!mobile) return null
  return (
    <button
      type="button"
      data-testid="enter-chat-mode"
      onClick={enterChatMode}
      className="text-link flex h-[34px] items-center gap-1.5 rounded-[3px] px-2 text-xs"
    >
      <Codicon name="screen-full" />
      Chat mode
    </button>
  )
}

function OnlineCount() {
  const online = useRoom((s) => onlineCount(s.members))
  if (online === 0) return null
  return (
    <span className="text-muted flex items-center gap-1.5 font-mono text-[11px]">
      <span className="bg-success size-1.5 rounded-full" aria-hidden />
      {online} online
    </span>
  )
}

/** Only drags that carry files from the computer (not text, not tabs). */
function carriesFiles(e: DragEvent): boolean {
  return e.dataTransfer.types.includes('Files')
}

/** The dropped files; folders can't be shared, so they are skipped (and reported). */
function droppedFiles(data: DataTransfer): File[] {
  const files: File[] = []
  let folders = 0
  for (const item of data.items) {
    if (item.kind !== 'file') continue
    if (item.webkitGetAsEntry()?.isDirectory === true) folders++
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  if (folders > 0) toast.error('Folders can’t be shared. Zip a folder first.')
  return files
}

/**
 * Lets files be dropped on the chat to share them. Drops on the chat never reach the editor's
 * "open as tabs" zone (it is a different part of the page), and the events are claimed here so the
 * page-wide guard against dropped files replacing the app lets them through.
 */
function ChatDropZone({ children }: { children: ReactNode }) {
  const [over, setOver] = useState(false)
  // dragenter/dragleave fire for every child crossed: count them so the overlay doesn't flicker.
  const depth = useRef(0)
  const canShare = canShareFiles()

  const claim = (e: DragEvent) => {
    if (!carriesFiles(e)) return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }

  return (
    <div
      className="relative flex h-full flex-col"
      onDragEnter={(e) => {
        if (!claim(e)) return
        depth.current += 1
        setOver(true)
      }}
      onDragOver={(e) => {
        if (claim(e)) e.dataTransfer.dropEffect = canShare ? 'copy' : 'none'
      }}
      onDragLeave={(e) => {
        if (!claim(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        if (!claim(e)) return
        depth.current = 0
        setOver(false)
        void shareFiles(droppedFiles(e.dataTransfer))
      }}
    >
      {children}
      {over && (
        <div
          className="border-focus bg-sidebar text-fg-strong pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 border-2 border-dashed p-4 text-center opacity-90"
          data-testid="chat-drop-overlay"
        >
          <Codicon name="attach" className="text-3xl!" />
          <p className="text-sm">{canShare ? 'Drop to share in chat' : FILES_INSECURE_MESSAGE}</p>
        </div>
      )}
    </div>
  )
}

/** The browser asks before the tab is closed while this page is sending a file. */
function useLeaveGuard(): void {
  const sending = useFileTransfers((s) => Object.keys(s.uploads).length > 0)
  useEffect(() => {
    if (!sending) return
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', guard)
    return () => {
      window.removeEventListener('beforeunload', guard)
    }
  }, [sending])
}

/** Chat panel (VS Code secondary side bar style). */
export function ChatPanel() {
  useLeaveGuard()
  return (
    <aside className="bg-sidebar h-full" aria-label="Chat">
      <ChatDropZone>
        <div className="border-border flex h-[35px] shrink-0 items-center gap-3 border-b pr-2 pl-4">
          <span className="section-title">Chat</span>
          <OnlineCount />
          <div className="ml-auto flex items-center gap-1">
            <ChatModeButton />
            <AutoCopyToggle />
          </div>
        </div>
        <MessageList />
        <TypingIndicator />
        <Composer />
      </ChatDropZone>
    </aside>
  )
}
