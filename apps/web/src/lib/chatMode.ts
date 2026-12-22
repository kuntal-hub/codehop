import { usePrefs } from '@/store/prefs'
import { useUi, type MobileView } from '@/store/ui'

/*
 * Chat mode: on a small screen, a room shown as a chat app (components/chatmode). It is a
 * preference, so it is still on after a reload or in the next room.
 */

export function enterChatMode(): void {
  usePrefs.getState().setChatMode(true)
}

/** Back to the normal phone layout, by default at its Chat view: the conversation goes on. */
export function exitChatMode(view: MobileView = 'chat'): void {
  useUi.setState({ startView: view })
  usePrefs.getState().setChatMode(false)
}
