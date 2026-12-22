import { colorForMember } from '@codehop/shared'
import { Avatar } from '@/components/chat/Avatar'
import { useTypingMembers } from '@/components/chat/useTypingText'
import { cn } from '@/lib/utils'

const MAX_FACES = 3

/**
 * Moving dots where the next message will appear, beside whoever is writing it. Hidden from screen
 * readers: the header says the same in words.
 */
export function TypingBubble() {
  const typing = useTypingMembers()
  if (typing.length === 0) return null
  return (
    <div
      aria-hidden
      data-testid="chat-mode-typing"
      className="cm-typing flex items-end gap-2 px-2 pt-2.5"
    >
      <span className="flex shrink-0">
        {typing.slice(0, MAX_FACES).map((m, i) => (
          <Avatar
            key={m.memberId}
            name={m.name}
            color={colorForMember(m.memberId).color}
            className={cn('size-7 rounded-full text-[10px]', i > 0 && '-ml-3')}
          />
        ))}
      </span>
      <span className="cm-bubble cm-bubble-last flex h-9 items-center gap-1 px-3.5">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </span>
    </div>
  )
}
