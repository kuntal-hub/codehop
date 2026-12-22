import { useTypingText } from './useTypingText'

export function TypingIndicator() {
  const text = useTypingText()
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
