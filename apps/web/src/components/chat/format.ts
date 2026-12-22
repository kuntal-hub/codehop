import type { ChatEntry } from '@/store/chatModel'

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function formatFull(ts: number): string {
  return new Date(ts).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getFullYear())}-${String(d.getMonth())}-${String(d.getDate())}`
}

export function dayLabel(ts: number): string {
  const key = dayKey(ts)
  const now = Date.now()
  if (key === dayKey(now)) return 'Today'
  if (key === dayKey(now - 86_400_000)) return 'Yesterday'
  return new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

export function startsDay(prev: ChatEntry | undefined, cur: ChatEntry): boolean {
  return !prev || dayKey(prev.createdAt) !== dayKey(cur.createdAt)
}

export function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}
