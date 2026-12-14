import { LIMITS, TAB_LANGUAGES, tabLanguageFromFileName } from '@codeshare/shared'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cancelNewFile, createNamedTab } from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import { newFileNameError, useTabs } from '@/store/tabs'
import { TabIcon } from './TabIcon'

/**
 * The name box for a new tab, as in VS Code's explorer: type `index.js` and Enter creates it as a
 * JavaScript tab. The icon follows the extension as you type; a taken or invalid name is explained
 * underneath. Escape cancels; clicking away creates the tab if the name is valid, else cancels.
 */
export function NewFileInput({
  className,
  inputClassName,
}: {
  className?: string
  inputClassName?: string
}) {
  const tabs = useTabs((s) => s.tabs)
  const [value, setValue] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const language = tabLanguageFromFileName(value.trim()) ?? 'plaintext'
  // Like VS Code, nothing is said about an empty name until Enter (which then just cancels).
  const error = value.trim() === '' ? null : newFileNameError(value, tabs)

  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.focus()
    input.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])

  const finish = (create: boolean) => {
    if (done.current) return
    if (create && !createNamedTab(value)) return
    done.current = true
    cancelNewFile()
  }

  return (
    <div className={cn('flex min-w-0 items-center gap-1.5', className)} data-testid="new-file">
      <TabIcon language={language} className="shrink-0 opacity-80" />
      <input
        ref={ref}
        aria-label="New file name"
        aria-invalid={error !== null}
        aria-describedby={error !== null ? 'new-file-error' : undefined}
        placeholder="name.ext, e.g. index.js"
        title={value.trim() === '' ? undefined : TAB_LANGUAGES[language].label}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={value}
        maxLength={LIMITS.maxTabTitleLength + 20}
        onChange={(e) => {
          setValue(e.target.value)
        }}
        onClick={(e) => {
          e.stopPropagation()
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            finish(value.trim() !== '')
          } else if (e.key === 'Escape') {
            e.preventDefault()
            finish(false)
          }
        }}
        onBlur={() => {
          finish(value.trim() !== '' && error === null)
        }}
        className={cn(
          'bg-input text-input-fg placeholder:text-placeholder min-w-0 flex-1 rounded-[2px] px-1 text-[13px] outline-1 -outline-offset-1',
          error !== null ? 'outline-error' : 'outline-focus',
          inputClassName,
        )}
      />
      {error !== null && <ErrorBubble anchor={ref} message={error} />}
    </div>
  )
}

/**
 * VS Code's validation message box, under the input. Rendered in a portal: the tab strip and the
 * side bar clip their overflow.
 */
function ErrorBubble({
  anchor,
  message,
}: {
  anchor: React.RefObject<HTMLInputElement | null>
  message: string
}) {
  const [rect, setRect] = useState<DOMRect | null>(null)

  useLayoutEffect(() => {
    const update = () => {
      setRect(anchor.current?.getBoundingClientRect() ?? null)
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, message])

  if (!rect) return null
  return createPortal(
    <div
      id="new-file-error"
      role="alert"
      data-testid="new-file-error"
      style={{
        top: rect.bottom,
        left: rect.left,
        maxWidth: `min(320px, calc(100vw - ${String(rect.left + 8)}px))`,
        minWidth: rect.width,
      }}
      className="bg-widget text-fg-strong border-error fixed z-50 border px-2 py-1 text-xs break-words shadow-md"
    >
      {message}
    </div>,
    document.body,
  )
}
