import { LIMITS, chatTextSchema } from '@codeshare/shared'
import { memo, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { deleteChat, editChat } from '@/lib/chat/chatActions'
import { copyWithToast } from '@/lib/clipboard'
import { openMessageAsTab } from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useTabs } from '@/store/tabs'
import { Markdown } from './Markdown'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function ActionButton({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: string
  label: string
  onClick: () => void
  danger?: boolean
}) {
  return (
    <Tooltip content={label} side="top">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn(
          'hover:bg-list-hover flex size-6 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:size-9',
          danger ? 'text-error' : 'text-muted hover:text-fg',
        )}
      >
        <Codicon name={icon} />
      </button>
    </Tooltip>
  )
}

function EditBox({ id, initial, onDone }: { id: string; initial: string; onDone: () => void }) {
  const [value, setValue] = useState(initial)
  const valid = chatTextSchema.safeParse(value).success
  const save = () => {
    if (!valid) return
    editChat(id, value)
    onDone()
  }
  return (
    <div className="flex flex-col gap-1">
      <textarea
        autoFocus
        value={value}
        rows={Math.min(10, value.split('\n').length + 1)}
        aria-label="Edit message"
        onChange={(e) => {
          setValue(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDone()
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            save()
          }
        }}
        className="bg-input text-input-fg border-focus w-full resize-y rounded-[2px] border px-2 py-1 font-mono text-[12px] outline-none"
      />
      <div className="text-muted flex items-center gap-2 text-[11px]">
        <span>Esc to cancel · Enter to save</span>
        <button type="button" className="text-link ml-auto hover:underline" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="text-link hover:underline disabled:opacity-50"
          disabled={!valid}
          onClick={save}
        >
          Save
        </button>
      </div>
    </div>
  )
}

export const MessageItem = memo(function MessageItem({
  message,
  showHeader,
  isOwn,
  canModerate,
}: {
  message: ChatEntry
  showHeader: boolean
  isOwn: boolean
  canModerate: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const canOpenAsTab = useTabs((s) => s.tabs.length < LIMITS.maxTabs)

  if (message.system) {
    // Server announcement (e.g. a host change): plain text, no actions.
    return (
      <li
        className="text-muted flex items-center gap-2 px-3 py-1.5 text-[11px]"
        data-testid="chat-system"
        data-message-id={message.id}
      >
        <span className="bg-border h-px flex-1" aria-hidden />
        <span className="text-center">
          {message.text} <span className="opacity-70">· {formatTime(message.createdAt)}</span>
        </span>
        <span className="bg-border h-px flex-1" aria-hidden />
      </li>
    )
  }

  const canEdit = isOwn && !message.deleted && !message.pending
  const canDelete = (isOwn || canModerate) && !message.deleted

  function onDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true)
      setTimeout(() => {
        setConfirmDelete(false)
      }, 3000)
      return
    }
    deleteChat(message.id)
  }

  return (
    <li
      className={cn('group hover:bg-list-hover/50 relative px-3', showHeader ? 'pt-2' : 'pt-0.5')}
      data-testid="chat-message"
      data-message-id={message.id}
    >
      {showHeader && (
        <div className="flex items-baseline gap-1.5 text-xs">
          <span className="text-fg-strong font-semibold" data-testid="chat-author">
            {message.authorName}
          </span>
          <span className="text-muted">· {formatTime(message.createdAt)}</span>
        </div>
      )}

      <div className="text-fg pr-2 text-[13px] leading-[1.45]">
        {message.deleted ? (
          <span className="text-muted italic" data-testid="chat-deleted">
            Message deleted
          </span>
        ) : editing ? (
          <EditBox
            id={message.id}
            initial={message.text}
            onDone={() => {
              setEditing(false)
            }}
          />
        ) : (
          <div data-testid="chat-text">
            <Markdown text={message.text} />
          </div>
        )}
        {!message.deleted && (message.pending || message.editedAt !== undefined) && (
          <div className="text-muted flex items-center gap-1 text-[11px]">
            {message.pending && (
              <span title="Waiting to send" data-testid="chat-pending">
                ⏳ sending…
              </span>
            )}
            {message.editedAt !== undefined && <span data-testid="chat-edited">(edited)</span>}
          </div>
        )}
      </div>

      {!message.deleted && !editing && (
        <div
          className={cn(
            'bg-sidebar border-border absolute top-1 right-2 flex items-center gap-0.5 rounded-[3px] border p-0.5 shadow-sm',
            'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100',
            confirmDelete && 'opacity-100',
          )}
        >
          <ActionButton
            icon="copy"
            label="Copy message"
            onClick={() => {
              void copyWithToast(message.text, 'Message copied')
            }}
          />
          {canOpenAsTab && (
            <ActionButton
              icon="go-to-file"
              label="Open as new tab"
              onClick={() => {
                openMessageAsTab(message.text, message.authorName)
              }}
            />
          )}
          {canEdit && (
            <ActionButton
              icon="edit"
              label="Edit"
              onClick={() => {
                setEditing(true)
              }}
            />
          )}
          {canDelete && (
            <ActionButton
              icon={confirmDelete ? 'check' : 'trash'}
              label={confirmDelete ? 'Click again to delete' : 'Delete'}
              danger={confirmDelete}
              onClick={onDelete}
            />
          )}
        </div>
      )}
    </li>
  )
})
