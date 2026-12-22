import { useEffect } from 'react'
import { noteRead } from '@/lib/chat/receipts'
import { pageActive } from '@/lib/notifications/system'
import type { ChatEntry } from '@/store/chatModel'
import { useUi } from '@/store/ui'

/**
 * Tells the room that this user has read the chat: while it is on screen at its newest message, in
 * the window they are using. Messages that arrive while they are away count once they come back.
 */
export function useReadReceipts(messages: ChatEntry[], atNewest: boolean): void {
  const shown = useUi((s) => s.chatShown)
  useEffect(() => {
    if (!shown || !atNewest) return
    const mark = () => {
      if (pageActive()) noteRead()
    }
    mark()
    window.addEventListener('focus', mark)
    document.addEventListener('visibilitychange', mark)
    return () => {
      window.removeEventListener('focus', mark)
      document.removeEventListener('visibilitychange', mark)
    }
  }, [messages, atNewest, shown])
}
