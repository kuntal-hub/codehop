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
    <div className="text-muted h-4 truncate px-3 text-[11px] italic" aria-live="polite">
      {text}
    </div>
  )
}
