import type { ChatMessage, ClientMessageOf, RoomView } from '@codeshare/shared'
import { toast } from 'sonner'
import { monotonicFactory } from 'ulid'
import { useChat } from '@/store/chat'
import { shell } from '@/store/ui'
import {
  applyDeleted,
  applyEdited,
  applyIncoming,
  mergeJoined,
  mergeRestored,
  type ChatEntry,
} from '@/store/chatModel'
import { useRoom } from '@/store/room'
import { copyWithToast } from '../clipboard'
import { control } from '../connection'
import { autoCopyMessage } from './autoCopy'

const nextId = monotonicFactory()
const TYPING_SEND_INTERVAL_MS = 2000
const TYPING_SHOW_MS = 5000
let lastTypingSent = 0
let chatRoomCode: string | null = null
const FLASH_MS = 1600
let flashTimer: ReturnType<typeof setTimeout> | undefined

// ---------------------------------------------------------------------------
// User actions
// ---------------------------------------------------------------------------

/**
 * Adds the message locally as pending (⏳) and sends it now, or after reconnecting. A message
 * written while replying is sent as a reply.
 */
export function sendChat(text: string): void {
  const { info, members } = useRoom.getState()
  if (!info) return
  const me = members.find((m) => m.memberId === info.you)
  const { replyingTo } = useChat.getState()
  const entry: ChatEntry = {
    id: nextId(),
    authorId: info.you,
    authorName: me?.name ?? 'Me',
    text,
    createdAt: Date.now(),
    version: 1,
    pending: true,
    ...(replyingTo !== null ? { replyTo: replyingTo } : {}),
  }
  useChat.setState((s) => ({ messages: [...s.messages, entry], replyingTo: null }))
  control.send(sendFrame(entry))
  lastTypingSent = 0
}

function sendFrame(m: ChatEntry): ClientMessageOf<'chat:send'> {
  return {
    type: 'chat:send',
    id: m.id,
    text: m.text,
    ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
  }
}

/** Starts a reply to `id` and puts the cursor in the chat input. */
export function startReply(id: string): void {
  const target = useChat.getState().messages.find((m) => m.id === id)
  if (!target || target.deleted === true || target.system === true) return
  useChat.setState({ replyingTo: id })
  shell.focusChat()
}

export function cancelReply(): void {
  useChat.setState({ replyingTo: null })
}

/** Scrolls the chat to message `id` and flashes it. False if it isn't in the list. */
export function revealMessage(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
  if (!el) return false
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  // One flash at a time; jumping again restarts it.
  clearTimeout(flashTimer)
  document.querySelector('.chat-flash')?.classList.remove('chat-flash')
  requestAnimationFrame(() => {
    el.classList.add('chat-flash')
    flashTimer = setTimeout(() => {
      el.classList.remove('chat-flash')
    }, FLASH_MS)
  })
  return true
}

export function editChat(id: string, text: string): void {
  const entry = useChat.getState().messages.find((m) => m.id === id)
  if (!entry || entry.deleted || entry.text === text) return
  if (entry.pending) {
    // Not on the server yet: just change what will be sent.
    useChat.setState((s) => ({
      messages: s.messages.map((m) => (m.id === id ? { ...m, text } : m)),
    }))
    return
  }
  if (control.send({ type: 'chat:edit', id, text })) return
  // Offline: show the edit now and replay it later.
  useChat.setState((s) => ({
    messages: s.messages.map((m) => (m.id === id ? { ...m, text, editedAt: Date.now() } : m)),
    queued: [...s.queued, { kind: 'edit', id, text }],
  }))
}

export function deleteChat(id: string): void {
  const entry = useChat.getState().messages.find((m) => m.id === id)
  if (!entry || entry.deleted) return
  if (entry.pending) {
    useChat.setState((s) => ({ messages: s.messages.filter((m) => m.id !== id) }))
    // If the send already went out, this deletes it; otherwise the server ignores it.
    control.send({ type: 'chat:delete', id })
    return
  }
  if (control.send({ type: 'chat:delete', id })) return
  useChat.setState((s) => ({
    messages: applyDeleted(s.messages, id),
    queued: [...s.queued, { kind: 'delete', id }],
  }))
}

/** Copies the raw text of the newest message (Ctrl/Cmd+Shift+C). */
export function copyLastMessage(): void {
  const last = useChat
    .getState()
    .messages.findLast((m) => m.deleted !== true && m.system !== true && m.text !== '')
  if (!last) {
    toast.info('No messages to copy yet.')
    return
  }
  void copyWithToast(last.text, `Copied ${last.authorName}’s message`)
}

/** Throttled "typing…" signal. */
export function signalTyping(): void {
  const now = Date.now()
  if (now - lastTypingSent < TYPING_SEND_INTERVAL_MS) return
  if (control.send({ type: 'chat:typing' })) lastTypingSent = now
}

// ---------------------------------------------------------------------------
// Server events
// ---------------------------------------------------------------------------

/**
 * After (re)joining: adopt the server history, then flush the outbox. After restoring a room the
 * server had lost, keep the union instead: our copy is what is being restored.
 */
export function onRoomJoined(state: RoomView, restoring = false): void {
  const local = chatRoomCode === state.code ? useChat.getState() : { messages: [], queued: [] }
  chatRoomCode = state.code
  const messages = (restoring ? mergeRestored : mergeJoined)(
    state.messages,
    state.tombstones,
    local.messages,
  )
  useChat.setState({ messages, queued: [], typing: {} })

  for (const m of messages) {
    if (m.pending) control.send(sendFrame(m))
  }
  for (const op of local.queued) {
    control.send(
      op.kind === 'edit'
        ? { type: 'chat:edit', id: op.id, text: op.text }
        : { type: 'chat:delete', id: op.id },
    )
  }
}

export function onChatMessage(message: ChatMessage): void {
  const before = useChat.getState().messages
  const isNew = !before.some((m) => m.id === message.id)
  useChat.setState((s) => {
    const { [message.authorId]: _done, ...typing } = s.typing
    return { messages: applyIncoming(s.messages, message), typing }
  })
  const you = useRoom.getState().info?.you
  if (isNew && message.authorId !== you && message.system !== true) void autoCopyMessage(message)
}

export function onChatEdited(message: ChatMessage): void {
  useChat.setState((s) => ({ messages: applyEdited(s.messages, message) }))
}

export function onChatDeleted(id: string): void {
  useChat.setState((s) => ({ messages: applyDeleted(s.messages, id) }))
}

export function onTyping(memberId: string): void {
  useChat.setState((s) => ({ typing: { ...s.typing, [memberId]: Date.now() + TYPING_SHOW_MS } }))
}

export function resetChatState(): void {
  chatRoomCode = null
  useChat.setState({ messages: [], queued: [], typing: {}, replyingTo: null })
}
