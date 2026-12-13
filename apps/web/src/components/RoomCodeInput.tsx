import { extractRoomCode, formatRoomCode, formatRoomCodeInput } from '@codeshare/shared'
import type { ClipboardEvent } from 'react'
import { cn } from '@/lib/utils'

/**
 * Room code field: auto-uppercases, maps O/I/L, inserts the dash, and accepts pasted links.
 * `value` is the formatted text (e.g. "K7Q-4MX").
 */
export function RoomCodeInput({
  value,
  onChange,
  onSubmit,
  className,
  id,
}: {
  value: string
  onChange: (formatted: string) => void
  onSubmit?: () => void
  className?: string
  id?: string
}) {
  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text')
    const code = extractRoomCode(text)
    if (code !== null) {
      e.preventDefault()
      onChange(formatRoomCode(code))
    }
  }

  return (
    <input
      id={id}
      value={value}
      onChange={(e) => {
        onChange(formatRoomCodeInput(e.target.value))
      }}
      onPaste={handlePaste}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSubmit?.()
      }}
      inputMode="text"
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      placeholder="K7Q-4MX"
      aria-label="Room code"
      maxLength={7}
      className={cn(
        'bg-input text-input-fg border-input-border placeholder:text-placeholder focus:border-focus h-11 w-full rounded-[2px] border px-3 text-center font-mono text-xl tracking-[0.2em] uppercase outline-none',
        className,
      )}
    />
  )
}
