import { chatTextSchema, LIMITS, utf8ByteLength } from '@codeshare/shared'
import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Codicon } from '@/components/Codicon'
import { sendChat, signalTyping } from '@/lib/chat/chatActions'
import { detectCode, fence } from '@/lib/chat/pasteDetect'
import { cn } from '@/lib/utils'
import { useConnection } from '@/store/connection'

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

export function Composer() {
  const [text, setText] = useState('')
  const [undo, setUndo] = useState<UndoState | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const connected = useConnection((s) => s.status === 'connected')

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
      <div className="flex items-end gap-1">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          placeholder={
            connected ? 'Message… (Shift+Enter for a new line)' : 'Message… (sends when connected)'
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
          className={cn(
            'bg-input text-input-fg border-input-border placeholder:text-placeholder focus:border-focus max-h-[220px] min-h-[30px] w-full resize-none rounded-[2px] border px-2 py-1 text-[13px] leading-[18px] outline-none',
            tooBig && 'border-error focus:border-error',
          )}
        />
        <button
          type="button"
          aria-label="Send message"
          disabled={!canSend}
          onClick={submit}
          className="bg-button text-button-fg hover:bg-button-hover flex size-[30px] shrink-0 items-center justify-center rounded-[2px] disabled:opacity-40 [@media(pointer:coarse)]:size-11"
        >
          <Codicon name="send" />
        </button>
      </div>
      {bytes > LIMITS.maxMessageBytes * 0.8 && (
        <div className={cn('mt-1 text-right text-[11px]', tooBig ? 'text-error' : 'text-muted')}>
          {formatKb(bytes)} / {formatKb(LIMITS.maxMessageBytes)}
        </div>
      )}
    </div>
  )
}
