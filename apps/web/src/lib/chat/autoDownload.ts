import type { ChatMessage } from '@codehop/shared'
import { shouldAutoDownload, useChatFilePrefs } from '@/store/chatFilePrefs'
import { startDownload } from '../files/transfers'

/** How long a tab claims a file for: the room's other tabs hear of it within moments. */
const CLAIM_MS = 10_000

/**
 * Saves a file that was just shared, if the settings say so. Only for new messages: files already
 * in the history when joining would be saved again after every reload.
 */
export function autoDownload(message: ChatMessage): void {
  const { file } = message
  if (!file || message.fileAvailable !== true) return
  if (!shouldAutoDownload(useChatFilePrefs.getState(), file)) return
  // Two tabs in the same room would each save a copy: the first to take the lock does it.
  const locks = (navigator as { locks?: LockManager }).locks
  if (!locks) {
    startDownload(message.id)
    return
  }
  void locks.request(`codehop:save:${message.id}`, { ifAvailable: true }, async (lock) => {
    if (!lock) return
    startDownload(message.id)
    await new Promise((done) => setTimeout(done, CLAIM_MS))
  })
}
