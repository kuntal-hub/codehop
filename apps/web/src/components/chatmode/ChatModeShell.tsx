import { useEffect, useState } from 'react'
import { exitChatMode } from '@/lib/chatMode'
import { useVisualViewportHeight } from '@/lib/useVisualViewportHeight'
import { useChat } from '@/store/chat'
import { registerShell, setChatShown, useUi } from '@/store/ui'
import { ChatModeComposer } from './ChatModeComposer'
import { ChatModeHeader } from './ChatModeHeader'
import { ChatModeList } from './ChatModeList'
import { MessageSheet } from './MessageSheet'
import { PeopleSheet } from './PeopleSheet'

/** Straight away, not on the next frame: iOS only opens the keyboard during the touch itself. */
function focusInput(): void {
  document.querySelector<HTMLTextAreaElement>('[data-testid=chat-input]')?.focus()
}

const nothing = () => undefined

/**
 * Chat mode: the room as a chat app on a phone. A header, the conversation and the message box;
 * the code, the bars and everything else are one tap (Exit) away.
 */
export function ChatModeShell() {
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [peopleOpen, setPeopleOpen] = useState(false)
  useVisualViewportHeight()

  useEffect(
    () =>
      registerShell({
        focusChat: focusInput,
        // E.g. "Review" on a join request: that view only exists outside chat mode.
        showView: (view) => {
          exitChatMode(view === 'people' ? 'people' : 'more')
        },
        toggleChat: nothing,
        toggleSideBar: nothing,
        toggleTerminal: nothing,
      }),
    [],
  )

  useEffect(() => {
    setChatShown(true)
    useUi.setState({ chatModeShown: true })
    return () => {
      setChatShown(false)
      useUi.setState({ chatModeShown: false })
      // The normal composer has no editing state.
      useChat.setState({ editing: null })
    }
  }, [])

  return (
    <div
      className="cm-shell flex h-[var(--app-height,100dvh)] flex-col overflow-hidden"
      data-testid="chat-mode"
    >
      <ChatModeHeader
        onOpenPeople={() => {
          setPeopleOpen(true)
        }}
      />
      <ChatModeList onMenu={setMenuFor} />
      <ChatModeComposer />
      <MessageSheet
        messageId={menuFor}
        onClose={() => {
          setMenuFor(null)
        }}
      />
      <PeopleSheet open={peopleOpen} onOpenChange={setPeopleOpen} />
    </div>
  )
}
