import {
  chatTextSchema,
  colorForMember,
  fileQuoteText,
  LIMITS,
  messageExcerpt,
  utf8ByteLength,
} from '@codehop/shared'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react'
import { Codicon } from '@/components/Codicon'
import {
  FILES_INSECURE_MESSAGE,
  cancelReply,
  revealMessage,
  sendChat,
  shareFiles,
  signalTyping,
} from '@/lib/chat/chatActions'
import { detectCode, fence } from '@/lib/chat/pasteDetect'
import { canShareFiles } from '@/lib/files/secure'
import { cn } from '@/lib/utils'
import { useChat } from '@/store/chat'
import { useConnection } from '@/store/connection'
import { useRoom } from '@/store/room'

const MAX_HEIGHT_PX = 220
const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches

/** True if the caret is inside an unclosed ``` fence (Enter should then insert a newline). */
function insideOpenFence(text: string, caret: number): boolean {
  const fences = text.slice(0, caret).match(/^\s*```/gm)
  return (fences?.length ?? 0) % 2 === 1
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

interface UndoState {
  /** Text to restore (the paste as typed, without the fence). */
  restore: string
  caret: number
  language: string
}

/** "Replying to Ben: …" above the input while a reply is being written. */
function ReplyBar({
  name,
  color,
  excerpt,
  onJump,
  onCancel,
}: {
  name: string
  color: string
  excerpt: string
  onJump: () => void
  onCancel: () => void
}) {
  return (
    <div
      className="chat-quote mb-1.5 flex items-stretch gap-1 rounded-[4px] border-l-2 py-0.5 pr-0.5 pl-2 text-[12px]"
      style={{ borderLeftColor: color }}
      data-testid="chat-reply-bar"
    >
      <button
        type="button"
        onClick={onJump}
        title="Go to the message"
        className="flex min-w-0 flex-1 flex-col text-left leading-[1.45]"
      >
        <span className="text-muted flex items-center gap-1">
          <Codicon name="reply" className="text-[12px]!" />
          Replying to{' '}
          <span className="truncate font-semibold" style={{ color }}>
            {name}
          </span>
        </span>
        <span className="text-muted truncate">{excerpt}</span>
      </button>
      <button
        type="button"
        aria-label="Cancel reply"
        title="Cancel reply (Esc)"
        onClick={onCancel}
        className="text-muted hover:text-fg hover:bg-list-hover flex size-6 shrink-0 items-center justify-center self-center rounded-[3px] [@media(pointer:coarse)]:size-9"
      >
        <Codicon name="close" />
      </button>
    </div>
  )
}

export function Composer() {
  const [text, setText] = useState('')
  const [undo, setUndo] = useState<UndoState | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const canShare = canShareFiles()
  const connected = useConnection((s) => s.status === 'connected')
  const replyingTo = useChat((s) => s.replyingTo)
  const replyTarget = useChat((s) =>
    s.replyingTo === null ? undefined : s.messages.find((m) => m.id === s.replyingTo),
  )
  const you = useRoom((s) => s.info?.you)

  // The message being answered was deleted (or dropped from the history): stop replying.
  useEffect(() => {
    if (replyingTo !== null && (!replyTarget || replyTarget.deleted === true)) cancelReply()
  }, [replyingTo, replyTarget])

  const bytes = utf8ByteLength(text)
  const tooBig = bytes > LIMITS.maxMessageBytes
  const canSend = chatTextSchema.safeParse(text).success

  // Auto-grow, and restore the caret after programmatic edits.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${String(Math.min(el.scrollHeight, MAX_HEIGHT_PX))}px`
    if (pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current)
      pendingCaret.current = null
    }
  }, [text])

  function submit() {
    if (!canSend) return
    sendChat(text)
    setText('')
    setUndo(null)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' && replyingTo !== null) {
      e.preventDefault()
      cancelReply()
      return
    }
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      submit()
      return
    }
    if (e.shiftKey || isCoarsePointer()) return
    if (insideOpenFence(text, e.currentTarget.selectionStart)) return
    e.preventDefault()
    submit()
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = e.clipboardData.getData('text/plain')
    // A pasted file (a screenshot, a file copied in the file manager) is shared, not typed.
    if (pasted === '' && e.clipboardData.files.length > 0) {
      e.preventDefault()
      void shareFiles([...e.clipboardData.files])
      return
    }
    const guess = detectCode(pasted)
    if (!guess) return
    const el = e.currentTarget
    const before = text.slice(0, el.selectionStart)
    // Don't wrap a paste that lands inside an existing fence.
    if (insideOpenFence(text, el.selectionStart)) return
    e.preventDefault()
    const after = text.slice(el.selectionEnd)
    const lead = before !== '' && !before.endsWith('\n') ? '\n' : ''
    const trail = after !== '' && !after.startsWith('\n') ? '\n' : ''
    const block = `${lead}${fence(pasted, guess.language)}${trail}`
    setText(before + block + after)
    pendingCaret.current = (before + block).length
    setUndo({
      restore: before + pasted + after,
      caret: (before + pasted).length,
      language: guess.language,
    })
  }

  return (
    <div className="border-border border-t p-2">
      {undo && (
        <div
          className="text-muted mb-1 flex items-center gap-2 text-[11px]"
          data-testid="paste-undo"
        >
          <Codicon name="code" />
          <span>Formatted as {undo.language ? `${undo.language} code` : 'code'}</span>
          <button
            type="button"
            className="text-link hover:underline"
            onClick={() => {
              setText(undo.restore)
              pendingCaret.current = undo.caret
              setUndo(null)
              ref.current?.focus()
            }}
          >
            Undo
          </button>
        </div>
      )}
      {replyTarget && replyTarget.deleted !== true && (
        <ReplyBar
          name={replyTarget.authorId === you ? 'yourself' : replyTarget.authorName}
          color={
            replyTarget.authorId === you
              ? 'var(--vsc-button-bg)'
              : colorForMember(replyTarget.authorId).color
          }
          excerpt={messageExcerpt(
            replyTarget.file ? fileQuoteText(replyTarget.file) : replyTarget.text,
          )}
          onJump={() => revealMessage(replyTarget.id)}
          onCancel={() => {
            cancelReply()
            ref.current?.focus()
          }}
        />
      )}
      <div
        className={cn(
          'bg-input border-widget-border focus-within:border-focus flex flex-col rounded-[6px] border transition-colors',
          // Touch screens have no key hints, so the send button sits beside the text.
          '[@media(pointer:coarse)]:flex-row [@media(pointer:coarse)]:items-end',
          tooBig && 'border-error focus-within:border-error',
        )}
      >
        <textarea
          ref={ref}
          value={text}
          rows={1}
          placeholder={
            !connected
              ? 'Message… (sends when connected)'
              : replyTarget
                ? 'Write a reply…'
                : 'Message the room…'
          }
          aria-label="Message"
          data-testid="chat-input"
          onChange={(e) => {
            setText(e.target.value)
            setUndo(null)
            if (e.target.value.trim() !== '') signalTyping()
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="text-input-fg placeholder:text-placeholder max-h-[220px] min-h-[36px] w-full min-w-0 resize-none bg-transparent px-2.5 pt-2 pb-1 text-[13px] leading-[19px] outline-none focus-visible:outline-none [@media(pointer:coarse)]:min-h-[52px] [@media(pointer:coarse)]:py-4"
        />
        <div className="flex items-center gap-1 pr-1.5 pb-1.5 pl-2.5 [@media(pointer:coarse)]:shrink-0 [@media(pointer:coarse)]:pt-1.5 [@media(pointer:coarse)]:pl-0">
          <span className="text-muted flex min-w-0 items-center gap-1 overflow-hidden text-[10.5px] whitespace-nowrap [@media(pointer:coarse)]:hidden">
            <span className="kbd">Enter</span>
            <span className="mr-1.5">send</span>
            <span className="kbd">Shift</span>
            <span className="kbd">Enter</span>
            <span className="mr-1.5">new line</span>
            <span className="kbd">```</span>
            <span>code</span>
          </span>
          <span className="flex-1" />
          {bytes > LIMITS.maxMessageBytes * 0.8 && (
            <span
              className={cn(
                'mr-1 shrink-0 font-mono text-[10.5px]',
                tooBig ? 'text-error' : 'text-muted',
              )}
            >
              {formatKb(bytes)} / {formatKb(LIMITS.maxMessageBytes)}
            </span>
          )}
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            data-testid="chat-attach-input"
            onChange={(e) => {
              void shareFiles([...(e.target.files ?? [])])
              // The same file can be picked again.
              e.target.value = ''
            }}
          />
          <button
            type="button"
            aria-label="Share a file"
            title={canShare ? 'Share a file' : FILES_INSECURE_MESSAGE}
            disabled={!canShare}
            data-testid="chat-attach"
            onClick={() => {
              fileInput.current?.click()
            }}
            className="text-muted hover:text-fg hover:bg-list-hover flex size-7 shrink-0 items-center justify-center rounded-[4px] disabled:opacity-50 disabled:hover:bg-transparent [@media(pointer:coarse)]:size-10"
          >
            <Codicon name="attach" />
          </button>
          <button
            type="button"
            aria-label="Send message"
            disabled={!canSend}
            onClick={submit}
            className="bg-button text-button-fg hover:bg-button-hover disabled:bg-button2 disabled:text-button2-fg flex size-7 shrink-0 items-center justify-center rounded-[4px] transition-colors disabled:opacity-50 [@media(pointer:coarse)]:size-10"
          >
            <Codicon name="send" />
          </button>
        </div>
      </div>
    </div>
  )
}
