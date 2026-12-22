import { Dialog } from 'radix-ui'
import { Codicon } from '@/components/Codicon'
import { startDownload } from '@/lib/files/transfers'
import { useChat } from '@/store/chat'
import { useFileTransfers } from '@/store/fileTransfers'
import { useUi } from '@/store/ui'

const buttonClass =
  'flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-white/15 [@media(pointer:coarse)]:size-11'

const close = () => {
  useUi.setState({ viewing: null })
}

/** A picture from the chat, as large as the window. It closes if the message is deleted. */
export function MediaViewer() {
  const id = useUi((s) => s.viewing)
  const url = useFileTransfers((s) => (id === null ? undefined : s.media[id]))
  const name = useChat((s) =>
    id === null ? undefined : s.messages.find((m) => m.id === id)?.file?.name,
  )
  return (
    <Dialog.Root
      open={id !== null && url !== undefined}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="media-viewer"
          className="fixed inset-0 z-50 flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white outline-none"
        >
          <div className="flex shrink-0 items-center gap-1 px-3 py-2">
            <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-medium">
              {name}
            </Dialog.Title>
            <button
              type="button"
              aria-label="Download"
              title="Download"
              onClick={() => {
                if (id !== null) startDownload(id)
              }}
              className={buttonClass}
            >
              <Codicon name="desktop-download" className="text-[18px]!" />
            </button>
            <Dialog.Close aria-label="Close" title="Close" className={buttonClass}>
              <Codicon name="close" className="text-[18px]!" />
            </Dialog.Close>
          </div>
          {/* A click beside the picture closes it too. */}
          <div
            className="flex min-h-0 flex-1 items-center justify-center p-3"
            onClick={(e) => {
              if (e.target === e.currentTarget) close()
            }}
          >
            <img src={url} alt={name} className="max-h-full max-w-full object-contain" />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
