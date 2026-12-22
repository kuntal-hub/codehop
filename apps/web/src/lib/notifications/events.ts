import { fileQuoteText, messageExcerpt, type ChatMessage } from '@codehop/shared'
import { useChat } from '@/store/chat'
import { useNotifications } from '@/store/notifications'
import { useRoom } from '@/store/room'
import { shell, useUi } from '@/store/ui'
import { chatNotice, SETTLING_MS } from './model'
import { notify } from './notify'
import { pageActive } from './system'

/*
 * Room events that notify and need more than one line at their call site: chat messages (with
 * the quiet window after joining and the background count) and the room going away.
 */

let joinedAt = 0
/** Chat notices since the page was last looked at (one browser notification shows them all). */
let unseen = 0
let watchingFocus = false

/** Restored and imported history arrives as live messages just after this: see SETTLING_MS. */
export function noteRoomJoined(): void {
  joinedAt = Date.now()
}

function watchFocus(): void {
  if (watchingFocus || typeof window === 'undefined') return
  watchingFocus = true
  window.addEventListener('focus', () => {
    unseen = 0
  })
}

const openChat = () => {
  shell.focusChat()
}

export function onChatNotice(message: ChatMessage, isNew: boolean): void {
  if (!isNew) return
  const room = useRoom.getState().info
  if (!room) return
  const replied =
    message.replyTo !== undefined &&
    useChat.getState().messages.some((m) => m.id === message.replyTo && m.authorId === room.you)
  const active = pageActive()
  const kind = chatNotice({
    message,
    you: room.you,
    repliedToMine: replied,
    pref: useNotifications.getState().chat,
    chatOnScreen: useUi.getState().chatShown,
    pageActive: active,
    settling: Date.now() - joinedAt < SETTLING_MS,
  })
  if (kind === null) return

  watchFocus()
  unseen = active ? 0 : unseen + 1
  const name = message.authorName
  const { file } = message
  const shared = file?.voice ? 'sent a voice message' : `shared ${file?.name ?? 'a file'}`
  const excerpt = file
    ? file.voice
      ? fileQuoteText(file)
      : file.name
    : messageExcerpt(message.text)
  let title =
    kind === 'reply' ? `${name} replied to you` : kind === 'file' ? `${name} ${shared}` : name
  let body = kind === 'file' ? undefined : excerpt
  // Several messages while away: one browser notification (same key) that counts them.
  if (kind !== 'reply' && unseen > 1) {
    title = `${String(unseen)} new messages`
    body = `${name}: ${excerpt}`
  }
  notify({
    kind,
    title,
    ...(body !== undefined ? { body } : {}),
    key: kind === 'reply' ? `reply-${message.id}` : `chat-${room.code}`,
    action: { label: 'Open chat', onClick: openChat },
    open: openChat,
  })
}

/** Removed, or the room ended: the ended screen says so in the app; this reaches an away user. */
export function notifyRoomGone(message: string): void {
  notify({ kind: 'room-ended', title: message, inApp: false })
}
