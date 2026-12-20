import type { ComponentProps, ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { formatElapsed, useWaking } from '@/lib/useWaking'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'

const STATUS_TEXT = {
  connecting: 'Connecting…',
  connected: 'Connected',
  disconnected: 'Reconnecting…',
} as const

const DOT = {
  connecting: 'bg-[#cca700]',
  connected: 'bg-[#89d185]',
  disconnected: 'bg-[#f48771]',
} as const

export function StatusItem({
  className,
  tooltip,
  ...props
}: ComponentProps<'button'> & { tooltip?: ReactNode }) {
  const el = (
    <button
      type="button"
      className={cn(
        'hover:bg-status-hover flex h-full items-center gap-1.5 px-2 whitespace-nowrap disabled:hover:bg-transparent',
        className,
      )}
      {...props}
    />
  )
  return tooltip !== undefined ? (
    <Tooltip content={tooltip} side="top">
      {el}
    </Tooltip>
  ) : (
    el
  )
}

export function ConnectionStatusItem() {
  const status = useConnection((s) => s.status)
  const { waking, elapsedMs } = useWaking()
  return (
    <div className="flex h-full items-center gap-1.5 px-2" role="status" data-testid="connection">
      <span className={cn('size-2 rounded-full', DOT[status])} aria-hidden />
      <span>
        {waking ? `Waking server (~1 min)… ${formatElapsed(elapsedMs)}` : STATUS_TEXT[status]}
      </span>
    </div>
  )
}

export function ThemeToggleItem() {
  const theme = usePrefs((s) => s.theme)
  const toggle = usePrefs((s) => s.toggleTheme)
  return (
    <StatusItem
      onClick={toggle}
      tooltip={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      aria-label="Toggle theme"
    >
      <Codicon name="color-mode" />
    </StatusItem>
  )
}

/** VS Code-style status bar. */
export function StatusBar({
  left,
  right,
  showConnection = true,
}: {
  left?: ReactNode
  right?: ReactNode
  /** Off in solo, which uses no connection. */
  showConnection?: boolean
}) {
  return (
    <footer className="bg-status text-status-fg flex h-[22px] shrink-0 items-center justify-between text-xs select-none">
      <div className="flex h-full items-center">
        {showConnection && <ConnectionStatusItem />}
        {left}
      </div>
      <div className="flex h-full items-center">
        {right}
        <NotificationBell />
        <ThemeToggleItem />
      </div>
    </footer>
  )
}
