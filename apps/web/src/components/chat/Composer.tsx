import { LIMITS } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { canRecordVoice } from '@/lib/chat/voice'
import { cn } from '@/lib/utils'
import { AttachButton } from './AttachButton'
import { EmojiButton } from './EmojiButton'
import { formatKb } from './format'
import { RecordingBar } from './RecordingBar'
import { ReplyBar } from './ReplyBar'
import { useComposer } from './useComposer'
import { useVoiceRecorder } from './useVoiceRecorder'

const iconButton =
  'text-muted hover:text-fg hover:bg-list-hover flex size-7 shrink-0 items-center justify-center rounded-[4px] disabled:opacity-50 disabled:hover:bg-transparent [@media(pointer:coarse)]:size-10'
const mainButton =
  'bg-button text-button-fg hover:bg-button-hover disabled:bg-button2 disabled:text-button2-fg flex size-7 shrink-0 items-center justify-center rounded-[4px] transition-colors disabled:opacity-50 [@media(pointer:coarse)]:size-10'

export function Composer() {
  const {
    ref,
    text,
    bytes,
    tooBig,
    canSend,
    connected,
    undo,
    undoPaste,
    replyTarget,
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
      <div className="border-border border-t p-2">
        {replyBar && <ReplyBar {...replyBar} />}
        <RecordingBar recording={voice.recording} onSend={voice.send} onCancel={voice.cancel} />
      </div>
    )
  }

  return (
    <div className="border-border border-t p-2">
      {undo && (
        <div
          className="text-muted mb-1 flex items-center gap-2 text-[11px]"
          data-testid="paste-undo"
        >
          <Codicon name="code" />
          <span>Formatted as {undo.language ? `${undo.language} code` : 'code'}</span>
          <button type="button" className="text-link hover:underline" onClick={undoPaste}>
            Undo
          </button>
        </div>
      )}
      {replyBar && <ReplyBar {...replyBar} />}
      <div
        className={cn(
          'bg-input border-widget-border focus-within:border-focus flex flex-col rounded-[6px] border transition-colors',
          // Touch screens have no key hints, so the send button sits beside the text.
          '[@media(pointer:coarse)]:flex-row [@media(pointer:coarse)]:items-end',
          tooBig && 'border-error focus-within:border-error',
        )}
      >
        <textarea
          ref={ref}
          value={text}
          rows={1}
          placeholder={
            !connected
              ? 'Message… (sends when connected)'
              : replyTarget
                ? 'Write a reply…'
                : 'Message the room…'
          }
          aria-label="Message"
          data-testid="chat-input"
          onChange={(e) => {
            change(e.target.value)
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="text-input-fg placeholder:text-placeholder max-h-[220px] min-h-[36px] w-full min-w-0 resize-none bg-transparent px-2.5 pt-2 pb-1 text-[13px] leading-[19px] outline-none focus-visible:outline-none [@media(pointer:coarse)]:min-h-[52px] [@media(pointer:coarse)]:py-4"
        />
        <div className="flex items-center gap-1 pr-1.5 pb-1.5 pl-2.5 [@media(pointer:coarse)]:shrink-0 [@media(pointer:coarse)]:pt-1.5 [@media(pointer:coarse)]:pl-0">
          {/* One line high: a hint that doesn't fit wraps out of sight instead of being cut. */}
          <span className="text-muted flex h-[18px] min-w-0 flex-wrap items-center gap-x-2.5 overflow-hidden text-[10.5px] leading-[18px] whitespace-nowrap [@media(pointer:coarse)]:hidden">
            <span className="flex h-[18px] items-center gap-1">
              <span className="kbd">Enter</span> send
            </span>
            <span className="flex h-[18px] items-center gap-1">
              <span className="kbd">Shift</span>
              <span className="kbd">Enter</span> new line
            </span>
            <span className="flex h-[18px] items-center gap-1">
              <span className="kbd">```</span> code
            </span>
          </span>
          <span className="flex-1" />
          {bytes > LIMITS.maxMessageBytes * 0.8 && (
            <span
              className={cn(
                'mr-1 shrink-0 font-mono text-[10.5px]',
                tooBig ? 'text-error' : 'text-muted',
              )}
            >
              {formatKb(bytes)} / {formatKb(LIMITS.maxMessageBytes)}
            </span>
          )}
          <EmojiButton className={iconButton} onPick={insert} onClosed={endInsert} />
          <AttachButton className={iconButton} />
          {/* With nothing written there is nothing to send: the microphone takes its place. */}
          {text === '' && canRecordVoice() ? (
            <button
              type="button"
              aria-label="Record a voice message"
              title="Record a voice message"
              data-testid="voice-record"
              onClick={voice.start}
              className={mainButton}
            >
              <Codicon name="mic" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send message"
              disabled={!canSend}
              onClick={submit}
              className={mainButton}
            >
              <Codicon name="send" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
