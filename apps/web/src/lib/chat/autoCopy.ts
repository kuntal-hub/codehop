import type { ChatMessage } from '@codeshare/shared'
import { toast } from 'sonner'
import { usePrefs } from '@/store/prefs'
import { copyText, copyWithToast } from '../clipboard'

/**
 * Auto-copy (§7): if enabled and the page has focus, copy the new message and confirm with a toast.
 * If the browser refuses (no user activation, unfocused tab, Safari/Firefox rules), offer a Copy
 * button instead, whose click is a user gesture. Never throws.
 */
export async function autoCopyMessage(message: ChatMessage): Promise<void> {
  if (!usePrefs.getState().autoCopy) return
  try {
    if (document.hasFocus() && (await copyText(message.text))) {
      toast.success(`Copied message from ${message.authorName}`, { duration: 2000 })
      return
    }
  } catch {
    // fall through to the manual option
  }
  toast(`New message from ${message.authorName}`, {
    duration: 10_000,
    action: {
      label: 'Copy',
      onClick: () => {
        void copyWithToast(message.text)
      },
    },
  })
}
