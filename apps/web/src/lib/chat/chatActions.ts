import {
  FILE_LIMITS,
  LIMITS,
  sanitizeFileName,
  type ChatFile,
  type ChatMessage,
  type ClientMessageOf,
  type RoomView,
  type VoiceInfo,
} from '@codehop/shared'
import { toast } from 'sonner'
import { monotonicFactory } from 'ulid'
import { getVisibleMessages, useChat } from '@/store/chat'
import { useConnection } from '@/store/connection'
import { shell } from '@/store/ui'
import {
  applyDeleted,
  applyEdited,
  applyIncoming,
  mergeJoined,
  mergeRestored,
  type ChatEntry,
} from '@/store/chatModel'
import { mergeReceipts } from '@/store/receiptsModel'
import { useRoom } from '@/store/room'
import { copyWithToast } from '../clipboard'
import { control } from '../connection'
import { sha256Hex } from '../files/fileHash'
import { canShareFiles } from '../files/secure'
import { holdFile, releaseFile } from '../files/transfers'
import { onChatNotice } from '../notifications/events'
import { autoCopyMessage } from './autoCopy'
import { autoDownload } from './autoDownload'
import { loadClearedAt, onClearedElsewhere, saveClearedAt } from './clearedChat'
import { noteDelivered, receiptsJoined, resetReceipts } from './receipts'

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
 * written while replying is sent as a reply. With `opts` (the terminal) the reply being written in
 * the chat is left alone, and `replyTo` says what this message answers.
 */
export function sendChat(text: string, opts?: { replyTo: string | null }): void {
  const { info, members } = useRoom.getState()
  if (!info) return
  const me = members.find((m) => m.memberId === info.you)
  const { replyingTo } = useChat.getState()
  const replyTo = opts ? opts.replyTo : replyingTo
  const entry: ChatEntry = {
    id: nextId(),
    authorId: info.you,
    authorName: me?.name ?? 'Me',
    text,
    createdAt: Date.now(),
    version: 1,
    pending: true,
    ...(replyTo !== null ? { replyTo } : {}),
  }
  useChat.setState((s) => ({
    messages: [...s.messages, entry],
    replyingTo: opts ? s.replyingTo : null,
  }))
  control.send(sendFrame(entry))
  lastTypingSent = 0
}

function sendFrame(m: ChatEntry): ClientMessageOf<'chat:send'> | ClientMessageOf<'chat:send-file'> {
  const replyTo = m.replyTo !== undefined ? { replyTo: m.replyTo } : {}
  if (m.file) return { type: 'chat:send-file', id: m.id, file: m.file, ...replyTo }
  return { type: 'chat:send', id: m.id, text: m.text, ...replyTo }
}

export const FILES_OFFLINE_MESSAGE = 'You’re offline — files can’t be shared right now.'
export const FILES_INSECURE_MESSAGE = 'Sharing files needs a secure (https) page.'

/** Whether files can be shared now; if not, says why in a toast. */
export function canShareNow(): boolean {
  if (!canShareFiles()) {
    toast.error(FILES_INSECURE_MESSAGE)
    return false
  }
  if (useConnection.getState().status !== 'connected') {
    toast.error(FILES_OFFLINE_MESSAGE)
    return false
  }
  return true
}

/** Opens the browser's file picker and shares what is picked (the palette's way in). */
export function pickAndShareFiles(): void {
  if (!canShareNow()) return
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.hidden = true
  input.addEventListener('change', () => {
    void shareFiles([...(input.files ?? [])])
    input.remove()
  })
  input.addEventListener('cancel', () => {
    input.remove()
  })
  document.body.append(input)
  input.click()
}

/**
 * Shares files in chat: each shows as a card ("Preparing…") while its fingerprint is computed,
 * then is sent. This page keeps the file in memory and serves downloads of it. Refuses (with a
 * toast) when offline or on an insecure page, empty files, files over the limit, and any beyond
 * the first 5. A reply being written is sent with the files. `voice` makes it a voice message.
 */
export async function shareFiles(files: File[], voice?: VoiceInfo): Promise<void> {
  if (files.length === 0 || !canShareNow()) return
  const { info, members } = useRoom.getState()
  if (!info) return
  if (files.length > FILE_LIMITS.maxPerPick) {
    const n = String(FILE_LIMITS.maxPerPick)
    toast.error(`You can share ${n} files at a time. The first ${n} were sent.`)
  }
  const me = members.find((m) => m.memberId === info.you)
  const { replyingTo } = useChat.getState()
  const accepted: { id: string; file: File }[] = []
  const entries: ChatEntry[] = []
  for (const file of files.slice(0, FILE_LIMITS.maxPerPick)) {
    const name = sanitizeFileName(file.name)
    if (file.size === 0) {
      toast.error('That file is empty.')
      continue
    }
    if (file.size > LIMITS.maxFileBytes) {
      toast.error(`${name} is larger than 25 MB.`)
      continue
    }
    const id = nextId()
    accepted.push({ id, file })
    const card: ChatFile = {
      name,
      size: file.size,
      type: file.type.slice(0, 100),
      sha256: '',
      ...(voice ? { voice } : {}),
    }
    entries.push({
      id,
      authorId: info.you,
      authorName: me?.name ?? 'Me',
      text: '',
      createdAt: Date.now(),
      version: 1,
      pending: true,
      preparing: true,
      file: card,
      ...(replyingTo !== null ? { replyTo: replyingTo } : {}),
    })
    holdFile(id, file, card)
  }
  if (entries.length === 0) return
  useChat.setState((s) => ({ messages: [...s.messages, ...entries], replyingTo: null }))
  for (const { id, file } of accepted) await sendPrepared(id, file)
}

/** Fingerprints a file, then sends its message (now, or after reconnecting). */
async function sendPrepared(id: string, file: File): Promise<void> {
  let sha256: string
  try {
    sha256 = await sha256Hex(file)
  } catch {
    const name = useChat.getState().messages.find((m) => m.id === id)?.file?.name ?? 'That file'
    useChat.setState((s) => ({ messages: s.messages.filter((m) => m.id !== id) }))
    releaseFile(id)
    toast.error(`${name} couldn’t be read.`)
    return
  }
  const entry = useChat.getState().messages.find((m) => m.id === id)
  // Stopped (or the room left) while preparing.
  if (!entry?.file || entry.preparing !== true) return
  const { preparing: _preparing, ...rest } = entry
  const ready: ChatEntry = { ...rest, file: { ...entry.file, sha256 } }
  useChat.setState((s) => ({ messages: s.messages.map((m) => (m.id === id ? ready : m)) }))
  control.send(sendFrame(ready))
}

/** Starts a reply to `id` and puts the cursor in the chat input. */
export function startReply(id: string): void {
  const target = useChat.getState().messages.find((m) => m.id === id)
  if (!target || target.deleted === true || target.system === true) return
  useChat.setState({ replyingTo: id, editing: null })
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
  // Stop sharing: drop the file and cancel its transfers.
  if (entry.file) releaseFile(id)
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

/**
 * Hides the history up to server time `until`, for this user only. The messages stay in memory:
 * this page may be the only copy left to restore the room from after a server restart.
 */
export function clearChatForMe(until: number): void {
  if (chatRoomCode === null) return
  saveClearedAt(chatRoomCode, until)
  applyClearedAt(until)
}

function applyClearedAt(clearedAt: number | null): void {
  useChat.setState({ clearedAt })
  // A reply to a message that is gone from view would be confusing: drop it.
  const { replyingTo } = useChat.getState()
  if (replyingTo !== null && !getVisibleMessages().some((m) => m.id === replyingTo)) cancelReply()
}

/** Follows the user clearing this room's chat in another tab, until the returned stop. */
export function watchClearedChat(): () => void {
  return onClearedElsewhere(() => {
    if (chatRoomCode !== null) applyClearedAt(loadClearedAt(chatRoomCode))
  })
}

/** Copies the raw text of the newest message (Ctrl/Cmd+Shift+C). */
export function copyLastMessage(): void {
  const last = getVisibleMessages().findLast(
    (m) => m.deleted !== true && m.system !== true && m.text !== '',
  )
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
  const sameRoom = chatRoomCode === state.code
  const local = sameRoom ? useChat.getState() : { messages: [], queued: [], receipts: {} }
  chatRoomCode = state.code
  const messages = (restoring ? mergeRestored : mergeJoined)(
    state.messages,
    state.tombstones,
    local.messages,
  )
  useChat.setState({
    messages,
    clearedAt: loadClearedAt(state.code),
    queued: [],
    typing: {},
    receipts: mergeReceipts(local.receipts, state.receipts ?? []),
  })
  receiptsJoined(state, sameRoom)

  for (const m of messages) {
    // A file still being fingerprinted is sent when it is ready.
    if (m.pending && m.preparing !== true) control.send(sendFrame(m))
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
  const copyable = message.system !== true && message.file === undefined
  if (isNew && message.authorId !== you) {
    if (copyable) void autoCopyMessage(message)
    autoDownload(message)
    noteDelivered()
  }
  onChatNotice(message, isNew)
}

export function onChatEdited(message: ChatMessage): void {
  useChat.setState((s) => ({ messages: applyEdited(s.messages, message) }))
}

export function onChatDeleted(id: string): void {
  // Someone else (the host) may have removed a file we share.
  releaseFile(id)
  useChat.setState((s) => ({ messages: applyDeleted(s.messages, id) }))
}

export function onTyping(memberId: string): void {
  useChat.setState((s) => ({ typing: { ...s.typing, [memberId]: Date.now() + TYPING_SHOW_MS } }))
}

export function resetChatState(): void {
  chatRoomCode = null
  resetReceipts()
  useChat.setState({
    messages: [],
    clearedAt: null,
    queued: [],
    typing: {},
    receipts: {},
    replyingTo: null,
    draft: '',
    editing: null,
  })
}
