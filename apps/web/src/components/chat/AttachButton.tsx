import { useRef } from 'react'
import { Codicon } from '@/components/Codicon'
import { FILES_INSECURE_MESSAGE, shareFiles } from '@/lib/chat/chatActions'
import { canShareFiles } from '@/lib/files/secure'

/** The paperclip: picks files and shares them in chat. */
export function AttachButton({ className }: { className: string }) {
  const fileInput = useRef<HTMLInputElement>(null)
  const canShare = canShareFiles()
  return (
    <>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        data-testid="chat-attach-input"
        onChange={(e) => {
          void shareFiles([...(e.target.files ?? [])])
          // The same file can be picked again.
          e.target.value = ''
        }}
      />
      <button
        type="button"
        aria-label="Share a file"
        title={canShare ? 'Share a file' : FILES_INSECURE_MESSAGE}
        disabled={!canShare}
        data-testid="chat-attach"
        onClick={() => {
          fileInput.current?.click()
        }}
        className={className}
      >
        <Codicon name="attach" />
      </button>
    </>
  )
}
