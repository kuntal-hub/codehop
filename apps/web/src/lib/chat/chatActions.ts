import type { ChatMessage, RoomView } from '@codeshare/shared'
import { toast } from 'sonner'
import { monotonicFactory } from 'ulid'
import { useChat } from '@/store/chat'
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

// ---------------------------------------------------------------------------
// User actions
// ---------------------------------------------------------------------------

/** Adds the message locally as pending (⏳) and sends it now, or after reconnecting. */
export function sendChat(text: string): void {
  const { info, members } = useRoom.getState()
  if (!info) return
  const me = members.find((m) => m.memberId === info.you)
  const entry: ChatEntry = {
    id: nextId(),
    authorId: info.you,
    authorName: me?.name ?? 'Me',
    text,
    createdAt: Date.now(),
    version: 1,
    pending: true,
  }
  useChat.setState((s) => ({ messages: [...s.messages, entry] }))
  control.send({ type: 'chat:send', id: entry.id, text })
  lastTypingSent = 0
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
    if (m.pending) control.send({ type: 'chat:send', id: m.id, text: m.text })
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
  useChat.setState({ messages: [], queued: [], typing: {} })
}
