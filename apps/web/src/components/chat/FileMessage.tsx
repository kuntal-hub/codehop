import { useState } from 'react'
import { canShareFiles } from '@/lib/files/secure'
import { previewOf } from '@/lib/files/kinds'
import type { ChatEntry } from '@/store/chatModel'
import { useFileTransfers } from '@/store/fileTransfers'
import { FileCard } from './FileCard'
import { MediaMessage } from './MediaMessage'
import { VoiceMessage } from './VoiceMessage'

/** A file message: a picture, a video or a voice message shown in the chat, or else a card. */
export function FileMessage({ message, isOwn }: { message: ChatEntry; isOwn: boolean }) {
  const url = useFileTransfers((s) => s.media[message.id])
  /** The browser can't show it after all (a damaged file, or a format it doesn't know). */
  const [broken, setBroken] = useState(false)
  const { file } = message
  if (!file) return null

  const preview = broken ? null : previewOf(file)
  const onBroken = () => {
    setBroken(true)
  }
  if (preview?.kind === 'audio' && file.voice) {
    return (
      <VoiceMessage
        message={message}
        voice={file.voice}
        url={url}
        isOwn={isOwn}
        onBroken={onBroken}
      />
    )
  }
  // With nothing to show and no way to get it, the card says why.
  const loadable = !isOwn && message.fileAvailable !== false && canShareFiles()
  if (!preview || preview.kind === 'audio' || (url === undefined && !loadable)) {
    return <FileCard message={message} isOwn={isOwn} />
  }
  return (
    <MediaMessage
      message={message}
      file={file}
      kind={preview.kind}
      url={url}
      isOwn={isOwn}
      onBroken={onBroken}
    />
  )
}
