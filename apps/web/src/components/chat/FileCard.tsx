import { formatBytes } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { deleteChat, FILES_INSECURE_MESSAGE } from '@/lib/chat/chatActions'
import { canShareFiles } from '@/lib/files/secure'
import { cancelDownload, heldFileIds, startDownload } from '@/lib/files/transfers'
import { cn } from '@/lib/utils'
import type { ChatEntry } from '@/store/chatModel'
import { useFileTransfers, type DownloadState } from '@/store/fileTransfers'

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
          : message.fileAvailable === false
            ? 'No longer available'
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

function DownloadButton({ messageId, disabled }: { messageId: string; disabled: boolean }) {
  return (
    <button
      type="button"
      className={cn(buttonClass, 'ml-auto shrink-0')}
      data-testid="file-download"
      disabled={disabled}
      onClick={() => {
        startDownload(messageId)
      }}
    >
      Download
    </button>
  )
}

function RelayNote() {
  return (
    <span className="text-muted text-[11px]" data-testid="file-relayed">
      via Codehop’s server, encrypted
    </span>
  )
}

/** A download in progress: what it is waiting for, or a progress bar, and Cancel. */
export function ActiveDownload({
  messageId,
  name,
  download,
}: {
  messageId: string
  name: string
  download: DownloadState
}) {
  const percent =
    download.size > 0 ? Math.min(100, Math.floor((download.received / download.size) * 100)) : 0
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        {download.status === 'receiving' ? (
          <>
            <div
              className="bg-button2 h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full"
              role="progressbar"
              aria-label="Download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              data-testid="file-progress"
            >
              <div className="bg-button h-full" style={{ width: `${String(percent)}%` }} />
            </div>
            <span
              className="text-muted w-9 text-right font-mono text-[11px]"
              data-testid="file-percent"
            >
              {`${String(percent)}%`}
            </span>
          </>
        ) : (
          <span className="text-muted min-w-0" data-testid="file-status">
            {download.status === 'waiting' ? `Waiting for ${name}…` : 'Connecting…'}
          </span>
        )}
        <button
          type="button"
          className="text-link ml-auto shrink-0 hover:underline"
          data-testid="file-cancel"
          onClick={() => {
            cancelDownload(messageId)
          }}
        >
          Cancel
        </button>
      </div>
      {download.relayed && <RelayNote />}
    </div>
  )
}

/** Someone else's file: Download, how the download is going, or why it can't be downloaded now. */
function OtherStatus({ message }: { message: ChatEntry }) {
  const download = useFileTransfers((s) => s.downloads[message.id])
  const gone = message.fileAvailable === false
  const secure = canShareFiles()
  const note = gone
    ? `No longer available — ask ${message.authorName} to share it again.`
    : !secure
      ? FILES_INSECURE_MESSAGE
      : null
  if (note !== null) {
    // "Downloaded" stays for the life of the page; downloading again needs the sender, so
    // Download is off and the note says why.
    if (download?.status === 'done') {
      return (
        <>
          <div className="flex min-w-0 flex-col">
            <span className="text-muted" data-testid="file-status">
              Downloaded
            </span>
            <span className="text-muted min-w-0" data-testid="file-note">
              {note}
            </span>
          </div>
          <DownloadButton messageId={message.id} disabled />
        </>
      )
    }
    return (
      <>
        <span className="text-muted min-w-0" data-testid="file-status">
          {note}
        </span>
        <DownloadButton messageId={message.id} disabled />
      </>
    )
  }
  if (
    download?.status === 'waiting' ||
    download?.status === 'connecting' ||
    download?.status === 'receiving'
  ) {
    return <ActiveDownload messageId={message.id} name={message.authorName} download={download} />
  }
  if (download?.status === 'done') {
    return (
      <>
        <div className="flex min-w-0 flex-col">
          <span className="text-muted" data-testid="file-status">
            Downloaded
          </span>
          {download.relayed && <RelayNote />}
        </div>
        <DownloadButton messageId={message.id} disabled={false} />
      </>
    )
  }
  if (download?.status === 'failed') {
    return (
      <>
        <span className="text-error min-w-0" data-testid="file-status" role="alert">
          {download.error ?? 'Download failed. Try again.'}
        </span>
        <button
          type="button"
          className={cn(buttonClass, 'ml-auto shrink-0')}
          data-testid="file-retry"
          onClick={() => {
            startDownload(message.id)
          }}
        >
          Retry
        </button>
      </>
    )
  }
  return <DownloadButton messageId={message.id} disabled={false} />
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
