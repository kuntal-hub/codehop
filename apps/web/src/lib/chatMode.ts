import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { useUi, type MobileView } from '@/store/ui'
import { session } from './storage'

/*
 * Chat mode: on a small screen, a room shown as a chat app (components/chatmode). Whether rooms
 * open in it is a preference saved in this browser. Exit only leaves it for the visit to this room
 * (also after a reload), so the next room opens in chat mode again; the switch in the settings
 * turns it off for good.
 */

function setExited(code: string | null): void {
  if (code === null) session.remove('chatModeExited')
  else session.set('chatModeExited', code)
  useUi.setState({ chatModeExited: code })
}

/** Whether the room on screen shows as chat mode (if the screen is small). */
export function useChatModeOn(): boolean {
  const wanted = usePrefs((s) => s.chatMode)
  const code = useRoom((s) => s.info?.code)
  const exited = useUi((s) => s.chatModeExited)
  return wanted && (exited === null || exited !== code)
}

/** Shows this room, and from now on every room, in chat mode. */
export function enterChatMode(): void {
  setExited(null)
  usePrefs.getState().setChatMode(true)
}

/** Back to the normal phone layout, by default at its Chat view: the conversation goes on. */
export function exitChatMode(view: MobileView = 'chat'): void {
  useUi.setState({ startView: view })
  setExited(useRoom.getState().info?.code ?? null)
}

/** Rooms open in the normal layout from now on. */
export function turnOffChatMode(): void {
  setExited(null)
  usePrefs.getState().setChatMode(false)
}

/** The visit to the room is over: coming back to it opens chat mode again. */
export function forgetChatModeExit(): void {
  if (useUi.getState().chatModeExited !== null) setExited(null)
}
