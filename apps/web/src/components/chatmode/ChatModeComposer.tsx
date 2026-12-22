import { LIMITS } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { AttachButton } from '@/components/chat/AttachButton'
import { EmojiButton } from '@/components/chat/EmojiButton'
import { formatKb } from '@/components/chat/format'
import { RecordingBar } from '@/components/chat/RecordingBar'
import { ReplyBar } from '@/components/chat/ReplyBar'
import { cancelEdit, useComposer } from '@/components/chat/useComposer'
import { useVoiceRecorder } from '@/components/chat/useVoiceRecorder'
import { canRecordVoice } from '@/lib/chat/voice'
import { cn } from '@/lib/utils'

const iconButton =
  'text-muted flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50'
const mainButton =
  'bg-button text-button-fg disabled:bg-button2 flex size-[46px] shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50'

/** The message box: grows with its text, with what you're replying to or editing above it. */
export function ChatModeComposer() {
  const {
    ref,
    text,
    bytes,
    tooBig,
    canSend,
    connected,
    undo,
    undoPaste,
    editing,
    replyBar,
    change,
    insert,
    endInsert,
    submit,
    onKeyDown,
    onPaste,
  } = useComposer()
  const voice = useVoiceRecorder()

  if (voice.recording) {
    return (
      <div className="shrink-0 px-2 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]">
        {replyBar && <ReplyBar {...replyBar} />}
        <RecordingBar
          recording={voice.recording}
          onSend={voice.send}
          onCancel={voice.cancel}
          large
        />
      </div>
    )
  }

  return (
    <div className="shrink-0 px-2 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]">
      {undo && (
        <div
          className="text-muted flex min-h-9 items-center gap-2 px-2 text-[13px]"
          data-testid="paste-undo"
        >
          <span>Formatted as {undo.language ? `${undo.language} code` : 'code'}</span>
          <button type="button" className="text-link min-h-9 px-1" onClick={undoPaste}>
            Undo
          </button>
        </div>
      )}
      {editing ? (
        <div
          className="text-muted flex min-h-9 items-center gap-2 px-2 text-[13px]"
          data-testid="chat-edit-bar"
        >
          <Codicon name="edit" />
          <span className="flex-1">Editing your message</span>
          <button type="button" className="text-link min-h-9 px-1" onClick={cancelEdit}>
            Cancel
          </button>
        </div>
      ) : (
        replyBar && <ReplyBar {...replyBar} />
      )}
      {bytes > LIMITS.maxMessageBytes * 0.8 && (
        <p className={cn('px-2 pb-1 text-[12px]', tooBig ? 'text-error' : 'text-muted')}>
          {formatKb(bytes)} of {formatKb(LIMITS.maxMessageBytes)}
        </p>
      )}
      <div className="flex items-end gap-2">
        <div
          className={cn(
            'bg-input border-widget-border focus-within:border-focus flex min-w-0 flex-1 items-end rounded-[23px] border',
            tooBig && 'border-error focus-within:border-error',
          )}
        >
          <textarea
            ref={ref}
            value={text}
            rows={1}
            placeholder={connected ? 'Message' : 'Message (sends when connected)'}
            aria-label={editing ? 'Edit message' : 'Message'}
            data-testid="chat-input"
            onChange={(e) => {
              change(e.target.value)
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            // 16px keeps iOS from zooming in.
            className="text-input-fg placeholder:text-placeholder max-h-[220px] min-h-11 w-full min-w-0 resize-none bg-transparent py-[11px] pr-1 pl-4 text-[16px] leading-[22px] outline-none focus-visible:outline-none"
          />
          <EmojiButton className={iconButton} onPick={insert} onClosed={endInsert} />
          {!editing && <AttachButton className={cn(iconButton, '-ml-1.5')} />}
        </div>
        {!editing && text === '' && canRecordVoice() ? (
          <button
            type="button"
            aria-label="Record a voice message"
            data-testid="voice-record"
            onClick={voice.start}
            className={mainButton}
          >
            <Codicon name="mic" className="text-[18px]!" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={editing ? 'Save edit' : 'Send message'}
            disabled={!canSend}
            // Keeps the focus in the message box, so the keyboard stays open.
            onPointerDown={(e) => {
              e.preventDefault()
            }}
            onMouseDown={(e) => {
              e.preventDefault()
            }}
            onClick={submit}
            className={mainButton}
          >
            <Codicon name={editing ? 'check' : 'send'} className="text-[18px]!" />
          </button>
        )}
      </div>
    </div>
  )
}
