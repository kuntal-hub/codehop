import { Codicon } from '@/components/Codicon'
import { cn } from '@/lib/utils'
import { useChat } from '@/store/chat'
import type { ChatEntry } from '@/store/chatModel'
import { messageStatus, statusDetail, type MessageStatus as Status } from '@/store/receiptsModel'
import { useRoom } from '@/store/room'

const LOOK: Record<Status, { icon: string; label: string }> = {
  pending: { icon: 'watch', label: 'Waiting to send' },
  sent: { icon: 'check', label: 'Sent' },
  delivered: { icon: 'check-all', label: 'Delivered' },
  read: { icon: 'check-all', label: 'Read' },
}

/** The ticks on your own message: sent, delivered, read (blue). Pointing at them says by whom. */
export function MessageStatus({ message, className }: { message: ChatEntry; className?: string }) {
  const members = useRoom((s) => s.members)
  // Selected as plain strings, so a receipt only re-renders the messages it changes.
  const status = useChat((s) => messageStatus(message, members, s.receipts))
  const detail = useChat((s) => statusDetail(message, members, s.receipts))
  const { icon, label } = LOOK[status]
  return (
    <span
      role="img"
      aria-label={label}
      title={detail}
      data-testid={status === 'pending' ? 'chat-pending' : 'chat-status'}
      data-status={status}
      className={cn('flex shrink-0', status === 'read' ? 'text-read' : 'text-muted', className)}
    >
      <Codicon name={icon} className="text-[14px]!" />
    </span>
  )
}

/** Who has received and read your message, in words. */
export function MessageStatusLine({ message }: { message: ChatEntry }) {
  const members = useRoom((s) => s.members)
  const detail = useChat((s) => statusDetail(message, members, s.receipts))
  return (
    <p className="text-muted px-5 pb-2 text-[13px]" data-testid="chat-status-line">
      {detail}
    </p>
  )
}
