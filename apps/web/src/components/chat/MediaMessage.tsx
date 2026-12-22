import { formatBytes, type ChatFile } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { loadMedia, startDownload } from '@/lib/files/transfers'
import type { ChatEntry } from '@/store/chatModel'
import { useFileTransfers } from '@/store/fileTransfers'
import { useUi } from '@/store/ui'
import { ActiveDownload } from './FileCard'
import { useAutoLoad } from './useAutoLoad'

/** What stands in for a picture or video that isn't on this page (yet). */
function Placeholder({
  message,
  kind,
  isOwn,
}: {
  message: ChatEntry
  kind: 'image' | 'video'
  isOwn: boolean
}) {
  const ref = useAutoLoad(message, isOwn)
  const download = useFileTransfers((s) => s.downloads[message.id])
  const load = () => {
    loadMedia(message.id)
  }
  const active = download && download.status !== 'done' && download.status !== 'failed'
  return (
    <div
      ref={ref}
      className="chat-quote flex h-[150px] w-[240px] max-w-full flex-col items-center justify-center gap-2 rounded-[6px] p-3 text-[12px]"
      data-testid="media-placeholder"
    >
      <Codicon
        name={kind === 'video' ? 'play-circle' : 'file-media'}
        className="text-muted text-[28px]!"
      />
      {active ? (
        <ActiveDownload messageId={message.id} name={message.authorName} download={download} />
      ) : (
        <>
          {download?.status === 'failed' && (
            <span className="text-error text-center" role="alert">
              {download.error ?? 'It couldn’t be loaded.'}
            </span>
          )}
          <button
            type="button"
            className="text-link hover:underline [@media(pointer:coarse)]:min-h-9"
            data-testid="media-load"
            onClick={load}
          >
            {download?.status === 'failed'
              ? 'Try again'
              : kind === 'video'
                ? 'Show video'
                : 'Show picture'}
          </button>
        </>
      )}
    </div>
  )
}

/** Name, size, how it is going, and Download. */
function Caption({
  message,
  file,
  isOwn,
  shown,
}: {
  message: ChatEntry
  file: ChatFile
  isOwn: boolean
  shown: boolean
}) {
  const download = useFileTransfers((s) => s.downloads[message.id])
  const sending = useFileTransfers((s) => s.uploads[message.id] ?? 0)
  const note = isOwn
    ? message.preparing === true
      ? 'Preparing…'
      : message.fileAvailable === false
        ? 'No longer available to others'
        : sending > 0
          ? `Sending to ${String(sending)}`
          : null
    : download?.status === 'done'
      ? 'Downloaded'
      : shown && download?.status === 'failed'
        ? (download.error ?? null)
        : null
  return (
    // Takes the picture's width, however long the name is.
    <div className="flex w-0 min-w-full items-center gap-2 text-[12px]">
      <div className="flex min-w-0 flex-1 flex-col leading-[1.35]">
        <span className="truncate" title={file.name} data-testid="file-name">
          {file.name}
        </span>
        <span className="text-muted text-[11px]">
          <span data-testid="file-size">{formatBytes(file.size)}</span>
          {note !== null && <span data-testid="file-status">{` · ${note}`}</span>}
        </span>
      </div>
      {!isOwn && (
        <button
          type="button"
          aria-label="Download"
          title="Download"
          data-testid="file-download"
          onClick={() => {
            startDownload(message.id)
          }}
          className="text-muted hover:text-fg hover:bg-list-hover flex size-7 shrink-0 items-center justify-center rounded-[4px] [@media(pointer:coarse)]:size-10"
        >
          <Codicon name="desktop-download" />
        </button>
      )}
    </div>
  )
}

/** A picture or a video, shown in the chat. */
export function MediaMessage({
  message,
  file,
  kind,
  url,
  isOwn,
  onBroken,
}: {
  message: ChatEntry
  file: ChatFile
  kind: 'image' | 'video'
  /** Undefined until this page has it. */
  url: string | undefined
  isOwn: boolean
  onBroken: () => void
}) {
  return (
    <div className="flex max-w-full min-w-[200px] flex-col gap-1.5" data-testid="media-message">
      {url === undefined ? (
        <Placeholder message={message} kind={kind} isOwn={isOwn} />
      ) : kind === 'image' ? (
        <button
          type="button"
          aria-label={`Open ${file.name}`}
          data-testid="media-open"
          onClick={() => {
            useUi.setState({ viewing: message.id })
          }}
          className="max-w-full cursor-zoom-in self-start overflow-hidden rounded-[6px]"
        >
          <img
            src={url}
            alt={file.name}
            // Dragged, it would look like a file being dropped on the chat.
            draggable={false}
            onError={onBroken}
            data-testid="media-image"
            className="block max-h-[320px] max-w-full"
          />
        </button>
      ) : (
        <video
          // The time makes iPhones show the first picture instead of a black box.
          src={`${url}#t=0.001`}
          aria-label={file.name}
          controls
          playsInline
          preload="metadata"
          onError={onBroken}
          data-testid="media-video"
          data-no-swipe
          className="block max-h-[320px] min-h-[120px] w-[320px] max-w-full rounded-[6px] bg-black"
        />
      )}
      <Caption message={message} file={file} isOwn={isOwn} shown={url !== undefined} />
    </div>
  )
}
