import { useEffect, useRef } from 'react'
import { loadMedia } from '@/lib/files/transfers'
import type { ChatEntry } from '@/store/chatModel'
import { useChatFilePrefs } from '@/store/chatFilePrefs'
import { useConnection } from '@/store/connection'
import { useFileTransfers } from '@/store/fileTransfers'

/** Starts a little before it scrolls into view. */
const MARGIN = '200px'

/**
 * Loads a message's picture, video or voice recording when it comes into view, if the settings
 * allow it. Returns the ref to put on what stands in for it until then.
 */
export function useAutoLoad(message: ChatEntry, isOwn: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const { id } = message
  const showMedia = useChatFilePrefs((s) => s.showMedia)
  const connected = useConnection((s) => s.status === 'connected')
  const untouched = useFileTransfers(
    (s) => s.media[id] === undefined && s.downloads[id] === undefined,
  )
  const wanted = showMedia && connected && untouched && !isOwn && message.fileAvailable !== false

  useEffect(() => {
    const el = ref.current
    if (!wanted || !el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        loadMedia(id, true)
      },
      { rootMargin: MARGIN },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [id, wanted])
  return ref
}
