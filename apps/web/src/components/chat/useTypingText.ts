import { useEffect, useState } from 'react'
import { useChat } from '@/store/chat'
import { useRoom } from '@/store/room'
import type { MemberInfo } from '@/store/roomModel'

/** Everyone else who is writing a message now. */
export function useTypingMembers(): MemberInfo[] {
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

  return Object.entries(typing)
    .filter(([, until]) => until > now)
    .flatMap(([id]) => members.find((m) => m.memberId === id) ?? [])
}

/** "Ben is typing…", or an empty string. */
export function useTypingText(): string {
  const names = useTypingMembers().map((m) => m.name)
  return names.length === 0
    ? ''
    : names.length === 1
      ? `${names[0] ?? ''} is typing…`
      : names.length === 2
        ? `${names[0] ?? ''} and ${names[1] ?? ''} are typing…`
        : 'Several people are typing…'
}
