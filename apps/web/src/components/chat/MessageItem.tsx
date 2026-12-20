import {
  LIMITS,
  chatTextSchema,
  colorForMember,
  fileQuoteText,
  messageExcerpt,
} from '@codehop/shared'
import { memo, useRef, useState, type CSSProperties } from 'react'
import { toast } from 'sonner'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { deleteChat, editChat, revealMessage, startReply } from '@/lib/chat/chatActions'
import { copyWithToast } from '@/lib/clipboard'
import { openMessageAsTab } from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useTabs } from '@/store/tabs'
import { FileCard } from './FileCard'
import { Markdown } from './Markdown'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatFull(ts: number): string {
  return new Date(ts).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  // Array.from keeps emoji and other surrogate pairs whole.
  const first = Array.from(parts[0] ?? '')[0] ?? '?'
  const second = parts.length > 1 ? (Array.from(parts.at(-1) ?? '')[0] ?? '') : ''
  return (first + second).toUpperCase()
}

function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span
      aria-hidden
      className="flex size-6 items-center justify-center rounded-[4px] font-mono text-[10px] font-semibold text-white select-none"
      style={{ backgroundColor: color }}
    >
      {initials(name)}
    </span>
  )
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

/** The quoted message at the top of a reply; clicking it jumps to the original. */
function ReplyQuote({ target, you }: { target: ChatEntry | undefined; you: string | undefined }) {
  if (!target) {
    return (
      <div
        className="chat-quote text-muted mb-1 border-widget-border rounded-[4px] border-l-2 px-2 py-0.5 text-[12px] italic"
        data-testid="chat-reply-quote"
      >
        Original message is no longer in the chat
      </div>
    )
  }
  const color =
    target.authorId === you ? 'var(--vsc-button-bg)' : colorForMember(target.authorId).color
  const name = target.authorId === you ? 'You' : target.authorName
  return (
    <button
      type="button"
      onClick={() => {
        if (!revealMessage(target.id)) toast.info('That message is no longer in the chat.')
      }}
      title="Go to the original message"
      style={{ borderLeftColor: color }}
      className="chat-quote mb-1 flex w-full min-w-0 flex-col rounded-[4px] border-l-2 px-2 py-0.5 text-left text-[12px] leading-[1.45]"
      data-testid="chat-reply-quote"
    >
      <span className="truncate font-semibold" style={{ color }}>
        {name}
      </span>
      <span className="text-muted line-clamp-2 break-words">
        {target.deleted ? (
          <i>Message deleted</i>
        ) : (
          messageExcerpt(target.file ? fileQuoteText(target.file) : target.text)
        )}
      </span>
    </button>
  )
}

function EditBox({ id, initial, onDone }: { id: string; initial: string; onDone: () => void }) {
  const [value, setValue] = useState(initial)
  const focused = useRef(false)
  const valid = chatTextSchema.safeParse(value).success
  const save = () => {
    if (!valid) return
    editChat(id, value)
    onDone()
  }
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        // Focused with the caret at the end, where an edit usually goes.
        ref={(el) => {
          if (!el || focused.current) return
          focused.current = true
          el.focus()
          el.setSelectionRange(el.value.length, el.value.length)
        }}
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
        className="bg-input text-input-fg border-focus w-full resize-y rounded-[3px] border px-2 py-1 font-mono text-[12px] outline-none"
      />
      <div className="text-muted flex items-center gap-1 text-[11px]">
        <span className="kbd">Esc</span>
        <span className="mr-1">cancel</span>
        <span className="kbd">Enter</span>
        <span>save</span>
        <button type="button" className="text-link ml-auto hover:underline" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="bg-button text-button-fg hover:bg-button-hover ml-1 rounded-[2px] px-2 py-0.5 disabled:opacity-50"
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
  replyTarget,
  you,
}: {
  message: ChatEntry
  showHeader: boolean
  isOwn: boolean
  canModerate: boolean
  /** The message this one replies to, if it is still in the list. */
  replyTarget: ChatEntry | undefined
  you: string | undefined
}) {
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const canOpenAsTab = useTabs((s) => s.tabs.length < LIMITS.maxTabs)

  if (message.system) {
    // Server announcement (e.g. a host change): plain text, no actions.
    return (
      <li className="flex justify-center px-3 py-2" data-message-id={message.id}>
        <span
          className="border-border bg-editor text-muted flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]"
          data-testid="chat-system"
        >
          <Codicon name="info" className="text-[12px]! opacity-80" />
          <span className="min-w-0">
            {message.text}{' '}
            <span className="font-mono opacity-70">· {formatTime(message.createdAt)}</span>
          </span>
        </span>
      </li>
    )
  }

  const isFile = message.file !== undefined
  // A shared file is never edited, and has no text to copy or open as a tab.
  const canEdit = isOwn && !message.deleted && !message.pending && !isFile
  const canDelete = (isOwn || canModerate) && !message.deleted
  const accent = isOwn ? 'var(--vsc-button-bg)' : colorForMember(message.authorId).color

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

  const header = showHeader && (
    <div
      className={cn(
        'mb-1 flex items-baseline gap-1.5 text-xs',
        isOwn ? 'flex-row-reverse pr-0.5' : 'pl-0.5',
      )}
    >
      {isOwn ? (
        <span className="text-fg-strong font-semibold">You</span>
      ) : (
        <span className="text-fg-strong truncate font-semibold" data-testid="chat-author">
          {message.authorName}
        </span>
      )}
      <span className="text-muted font-mono text-[10.5px]">{formatTime(message.createdAt)}</span>
    </div>
  )

  const bubbleStyle: CSSProperties = message.deleted
    ? {}
    : isOwn
      ? { borderRightColor: accent }
      : { borderLeftColor: accent }

  const bubble = (
    <div
      title={formatFull(message.createdAt)}
      style={bubbleStyle}
      className={cn(
        'text-fg min-w-0 rounded-[6px] border px-2.5 py-1.5 text-[13px] leading-[1.5]',
        editing ? 'w-full' : 'w-fit max-w-full',
        message.deleted
          ? 'border-widget-border border-dashed bg-transparent'
          : isOwn
            ? 'chat-bubble-own border-r-2'
            : 'chat-bubble-other border-l-2',
        showHeader && !message.deleted && (isOwn ? 'rounded-tr-[2px]' : 'rounded-tl-[2px]'),
        message.pending && 'opacity-70',
      )}
    >
      {message.deleted ? (
        <span className="text-muted flex items-center gap-1.5 italic" data-testid="chat-deleted">
          <Codicon name="circle-slash" className="text-[12px]!" />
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
        <>
          {message.replyTo !== undefined && <ReplyQuote target={replyTarget} you={you} />}
          {isFile ? (
            <FileCard message={message} isOwn={isOwn} />
          ) : (
            <div data-testid="chat-text">
              <Markdown text={message.text} />
            </div>
          )}
        </>
      )}
      {!message.deleted && (message.pending || message.editedAt !== undefined) && (
        <div className="text-muted mt-0.5 flex items-center justify-end gap-1.5 font-mono text-[10px]">
          {message.pending && (
            <span
              title="Waiting to send"
              className="flex items-center gap-1"
              data-testid="chat-pending"
            >
              <Codicon name="loading" className="codicon-modifier-spin text-[11px]!" />
              sending…
            </span>
          )}
          {message.editedAt !== undefined && <span data-testid="chat-edited">(edited)</span>}
        </div>
      )}
    </div>
  )

  const actions = !message.deleted && !editing && (
    <div
      className={cn(
        'bg-widget border-widget-border z-10 flex items-center gap-0.5 rounded-[4px] border p-0.5 shadow-md',
        // Floats on the empty side of the row; on touch screens it sits under the bubble.
        'absolute',
        showHeader ? 'top-0' : '-top-3',
        isOwn ? 'left-0' : 'right-0',
        'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
        // Touch: tapping the message (which focuses it) shows the actions under the bubble.
        '[@media(pointer:coarse)]:static [@media(pointer:coarse)]:mt-1 [@media(pointer:coarse)]:hidden [@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:group-focus-within:flex',
        confirmDelete && 'opacity-100 [@media(pointer:coarse)]:flex',
      )}
    >
      {!message.pending && (
        <ActionButton
          icon="reply"
          label="Reply"
          onClick={() => {
            startReply(message.id)
          }}
        />
      )}
      {!isFile && (
        <ActionButton
          icon="copy"
          label="Copy message"
          onClick={() => {
            void copyWithToast(message.text, 'Message copied')
          }}
        />
      )}
      {canOpenAsTab && !isFile && (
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
  )

  return (
    <li
      // tabIndex -1: a tap focuses the message (revealing its actions) without adding tab stops.
      tabIndex={-1}
      className={cn('group flex gap-2 px-3 outline-none', showHeader ? 'pt-3' : 'pt-1')}
      data-testid="chat-message"
      data-message-id={message.id}
      data-own={isOwn ? 'true' : undefined}
    >
      {isOwn ? (
        <div className="relative flex min-w-0 flex-1 flex-col items-end pl-[12%]">
          {header}
          {bubble}
          {actions}
        </div>
      ) : (
        <>
          <div className="w-6 shrink-0 pt-0.5">
            {showHeader && <Avatar name={message.authorName} color={accent} />}
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col items-start pr-[8%]">
            {header}
            {bubble}
            {actions}
          </div>
        </>
      )}
    </li>
  )
})
