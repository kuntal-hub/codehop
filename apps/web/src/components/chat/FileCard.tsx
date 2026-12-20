import { formatBytes } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { deleteChat } from '@/lib/chat/chatActions'
import { canShareFiles } from '@/lib/files/secure'
import { heldFileIds, startDownload } from '@/lib/files/transfers'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useFileTransfers } from '@/store/fileTransfers'

const buttonClass =
  'bg-button text-button-fg hover:bg-button-hover disabled:bg-button2 disabled:text-button2-fg rounded-[2px] px-2 py-0.5 text-[12px] disabled:opacity-60'

/** The sender's view: whether this tab serves the file, who is downloading it, Stop sharing. */
function OwnStatus({ message }: { message: ChatEntry }) {
  const sending = useFileTransfers((s) => s.uploads[message.id] ?? 0)
  const here = heldFileIds().includes(message.id)
  return (
    <>
      <span className="text-muted" data-testid="file-status">
        {message.preparing === true
          ? 'Preparing…'
          : here
            ? 'Shared from this tab'
            : 'Shared from another tab of yours'}
        {sending > 0 && (
          <span data-testid="file-sending">{` · Sending to ${String(sending)}`}</span>
        )}
      </span>
      <button
        type="button"
        className="text-link ml-auto hover:underline"
        data-testid="file-stop"
        onClick={() => {
          deleteChat(message.id)
        }}
      >
        Stop sharing
      </button>
    </>
  )
}

/** Someone else's file: Download, or why it can't be downloaded now. */
function OtherStatus({ message }: { message: ChatEntry }) {
  const gone = message.fileAvailable === false
  const secure = canShareFiles()
  const note = gone
    ? `No longer available — ask ${message.authorName} to share it again.`
    : !secure
      ? 'Sharing files needs a secure (https) page.'
      : null
  return (
    <>
      {note !== null && (
        <span className="text-muted min-w-0" data-testid="file-status">
          {note}
        </span>
      )}
      <button
        type="button"
        className={cn(buttonClass, 'ml-auto shrink-0')}
        data-testid="file-download"
        disabled={gone || !secure}
        onClick={() => {
          startDownload(message.id)
        }}
      >
        Download
      </button>
    </>
  )
}

/** A file message: its name and size, and what can be done with it. */
export function FileCard({ message, isOwn }: { message: ChatEntry; isOwn: boolean }) {
  const { file } = message
  if (!file) return null
  return (
    <div className="flex min-w-[200px] flex-col gap-1.5" data-testid="file-card">
      <div className="flex min-w-0 items-center gap-2">
        <Codicon name="file" className="text-muted text-[16px]!" />
        <div className="flex min-w-0 flex-col leading-[1.35]">
          <span className="truncate font-semibold" title={file.name} data-testid="file-name">
            {file.name}
          </span>
          <span className="text-muted font-mono text-[11px]" data-testid="file-size">
            {formatBytes(file.size)}
          </span>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-2 text-[12px]">
        {isOwn ? <OwnStatus message={message} /> : <OtherStatus message={message} />}
      </div>
    </div>
  )
}
