import { cn } from '@/lib/utils'

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  // Array.from keeps emoji and other surrogate pairs whole.
  const first = Array.from(parts[0] ?? '')[0] ?? '?'
  const second = parts.length > 1 ? (Array.from(parts.at(-1) ?? '')[0] ?? '') : ''
  return (first + second).toUpperCase()
}

export function Avatar({
  name,
  color,
  className,
}: {
  name: string
  color: string
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-6 items-center justify-center rounded-[4px] font-mono text-[10px] font-semibold text-white select-none',
        className,
      )}
      style={{ backgroundColor: color }}
    >
      {initials(name)}
    </span>
  )
}
