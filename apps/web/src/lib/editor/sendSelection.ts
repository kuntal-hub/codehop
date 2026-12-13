import { LIMITS, utf8ByteLength, type TabMeta } from '@codeshare/shared'
import { toast } from 'sonner'
import { sendChat } from '../chat/chatActions'
import { getActiveEditor } from './activeEditor'
import { selectionMessage } from './selectionMessage'

/** "Send selection to chat" (§7). */
export function sendSelectionToChat(tab: TabMeta): void {
  const code = getActiveEditor()?.getSelectedText() ?? ''
  if (code.trim() === '') {
    toast.info('Select some code first.')
    return
  }
  const message = selectionMessage(code, tab)
  if (utf8ByteLength(message) > LIMITS.maxMessageBytes) {
    toast.error('That selection is too big for a chat message (100 KB max).')
    return
  }
  sendChat(message)
  toast.success('Sent to chat')
}
