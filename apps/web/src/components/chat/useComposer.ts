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
import {
  cancelReply,
  editChat,
  revealMessage,
  sendChat,
  shareFiles,
  signalTyping,
} from '@/lib/chat/chatActions'
import { detectCode, fence } from '@/lib/chat/pasteDetect'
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

interface UndoState {
  /** Text to restore (the paste as typed, without the fence). */
  restore: string
  caret: number
  language: string
}

/** Changes the text being written: the message being edited, or else the draft. */
function setText(text: string): void {
  useChat.setState((s) => (s.editing ? { editing: { ...s.editing, text } } : { draft: text }))
}

export function cancelEdit(): void {
  useChat.setState({ editing: null })
}

/**
 * What the chat input does (sending, replying, editing, code pasted as a fence, growing with its
 * text), shared by the chat panel and chat mode, which draw it differently.
 */
export function useComposer() {
  const editing = useChat((s) => s.editing)
  const draft = useChat((s) => s.draft)
  const text = editing ? editing.text : draft
  const [undo, setUndo] = useState<UndoState | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)
  /** Where the next emoji goes, while the picker is open. */
  const insertAt = useRef<number | null>(null)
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

  // The same for the message being edited.
  const editId = editing?.id
  const editable = useChat(
    (s) => editId === undefined || s.messages.some((m) => m.id === editId && m.deleted !== true),
  )
  useEffect(() => {
    if (!editable) cancelEdit()
  }, [editable])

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

  // An edit starts with the cursor after the text.
  useLayoutEffect(() => {
    const el = ref.current
    if (editId !== undefined) el?.setSelectionRange(el.value.length, el.value.length)
  }, [editId])

  function submit() {
    if (!canSend) return
    if (editing) {
      editChat(editing.id, text)
      cancelEdit()
    } else {
      sendChat(text)
      setText('')
    }
    setUndo(null)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' && (editing !== null || replyingTo !== null)) {
      e.preventDefault()
      if (editing) cancelEdit()
      else cancelReply()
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

  /** Puts `piece` where the cursor is (or replaces the selection), without taking the focus. */
  function insert(piece: string) {
    const el = ref.current
    const from = insertAt.current ?? el?.selectionStart ?? text.length
    const to = insertAt.current ?? el?.selectionEnd ?? from
    insertAt.current = from + piece.length
    setText(text.slice(0, from) + piece + text.slice(to))
    setUndo(null)
    if (!editing) signalTyping()
  }

  /** The picker closed; `focus` puts the cursor back in the text, after what was inserted. */
  function endInsert(focus: boolean) {
    const at = insertAt.current
    insertAt.current = null
    const el = ref.current
    if (!focus || !el) return
    el.focus()
    if (at !== null) el.setSelectionRange(at, at)
  }

  const own = replyTarget?.authorId === you
  return {
    ref,
    text,
    bytes,
    tooBig,
    canSend,
    connected,
    undo,
    undoPaste: () => {
      if (!undo) return
      setText(undo.restore)
      pendingCaret.current = undo.caret
      setUndo(null)
      ref.current?.focus()
    },
    editing,
    replyTarget,
    /** What the "Replying to" bar shows, while a reply is being written. */
    replyBar:
      replyTarget && replyTarget.deleted !== true
        ? {
            name: own ? 'yourself' : replyTarget.authorName,
            color: own ? 'var(--vsc-button-bg)' : colorForMember(replyTarget.authorId).color,
            excerpt: messageExcerpt(
              replyTarget.file ? fileQuoteText(replyTarget.file) : replyTarget.text,
            ),
            onJump: () => revealMessage(replyTarget.id),
            onCancel: () => {
              cancelReply()
              ref.current?.focus()
            },
          }
        : null,
    change: (next: string) => {
      setText(next)
      setUndo(null)
      if (!editing && next.trim() !== '') signalTyping()
    },
    insert,
    endInsert,
    submit,
    onKeyDown,
    onPaste,
  }
}
