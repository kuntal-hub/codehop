import { fileQuoteText, messageExcerpt } from '@codehop/shared'
import { use, useState } from 'react'
import { MessageStatusLine } from '@/components/chat/MessageStatus'
import { deleteChat, startReply } from '@/lib/chat/chatActions'
import { copyWithToast } from '@/lib/clipboard'
import { useChat } from '@/store/chat'
import type { ChatEntry } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import { shell } from '@/store/ui'
import { Sheet, SheetRow } from './Sheet'
import { SheetClose } from './sheetClose'

function startEdit(message: ChatEntry): void {
  useChat.setState({ editing: { id: message.id, text: message.text }, replyingTo: null })
  shell.focusChat()
}

function Actions({ message }: { message: ChatEntry }) {
  const close = use(SheetClose)
  const isOwn = useRoom((s) => s.info?.you === message.authorId)
  const isHost = useRoom((s) => s.info?.viewerRole === 'host')
  const [confirming, setConfirming] = useState(false)
  const isFile = message.file !== undefined

  if (confirming) {
    return (
      <>
        <SheetRow
          icon="trash"
          danger
          onClick={() => {
            deleteChat(message.id)
            close()
          }}
        >
          Delete for everyone
        </SheetRow>
        <SheetRow
          icon="close"
          onClick={() => {
            setConfirming(false)
          }}
        >
          Keep it
        </SheetRow>
      </>
    )
  }
  return (
    <>
      {isOwn && <MessageStatusLine message={message} />}
      {message.pending !== true && (
        <SheetRow
          icon="reply"
          onClick={() => {
            close(() => {
              startReply(message.id)
            })
          }}
        >
          Reply
        </SheetRow>
      )}
      {!isFile && (
        <SheetRow
          icon="copy"
          onClick={() => {
            void copyWithToast(message.text, 'Message copied')
            close()
          }}
        >
          Copy text
        </SheetRow>
      )}
      {isOwn && !isFile && message.pending !== true && (
        <SheetRow
          icon="edit"
          onClick={() => {
            close(() => {
              startEdit(message)
            })
          }}
        >
          Edit
        </SheetRow>
      )}
      {(isOwn || isHost) && (
        <SheetRow
          icon="trash"
          danger
          onClick={() => {
            setConfirming(true)
          }}
        >
          {isFile && message.file?.voice === undefined ? 'Stop sharing…' : 'Delete…'}
        </SheetRow>
      )}
    </>
  )
}

/** What can be done with a message (hold it, or right-click). */
export function MessageSheet({
  messageId,
  onClose,
}: {
  messageId: string | null
  onClose: () => void
}) {
  // Looked up live: it closes if someone deletes the message meanwhile.
  const message = useChat((s) =>
    messageId === null
      ? undefined
      : s.messages.find((m) => m.id === messageId && m.deleted !== true),
  )
  return (
    <Sheet
      open={message !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={
        message ? messageExcerpt(message.file ? fileQuoteText(message.file) : message.text) : ''
      }
      testId="message-sheet"
    >
      {message && <Actions key={message.id} message={message} />}
    </Sheet>
  )
}
