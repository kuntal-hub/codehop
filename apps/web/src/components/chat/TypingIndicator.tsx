import { useEffect, useState } from 'react'
import { useChat } from '@/store/chat'
import { useRoom } from '@/store/room'

export function TypingIndicator() {
  const typing = useChat((s) => s.typing)
  const members = useRoom((s) => s.members)
  const [now, setNow] = useState(() => Date.now())

  const hasAny = Object.keys(typing).length > 0
  useEffect(() => {
    if (!hasAny) return
    const t = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(t)
    }
  }, [hasAny])

  const names = Object.entries(typing)
    .filter(([, until]) => until > now)
    .map(([id]) => members.find((m) => m.memberId === id)?.name)
    .filter((n): n is string => n !== undefined)

  const text =
    names.length === 0
      ? ''
      : names.length === 1
        ? `${names[0] ?? ''} is typing…`
        : names.length === 2
          ? `${names[0] ?? ''} and ${names[1] ?? ''} are typing…`
          : 'Several people are typing…'

  return (
    <div className="text-muted flex h-5 items-center gap-2 px-4 text-[11px]" aria-live="polite">
      {text && (
        <>
          <span className="flex items-center gap-[3px]" aria-hidden>
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
          </span>
          <span className="truncate">{text}</span>
        </>
      )}
    </div>
  )
}
