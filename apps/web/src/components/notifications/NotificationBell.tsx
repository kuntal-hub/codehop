import { Popover } from 'radix-ui'
import { useEffect, useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { unreadCount, type NotificationKind } from '@/lib/notifications/model'
import {
  clearNotifications,
  markNotificationsRead,
  setDnd,
  useNotifications,
} from '@/store/notifications'
import { setNotificationsOpen, useUi } from '@/store/ui'
import { useWorkspace } from '@/store/workspace'
import { BrowserNotificationsSwitch } from './BrowserNotificationsSwitch'

const ICON: Record<NotificationKind, string> = {
  invite: 'mail',
  'join-request': 'person-add',
  chat: 'comment',
  reply: 'reply',
  file: 'file',
  host: 'star-full',
  'room-ended': 'circle-slash',
  people: 'organization',
}

function timeAgo(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${String(min)} min`
  return `${String(Math.floor(min / 60))} h`
}

/** Re-renders every minute while shown, so relative times stay right. */
function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now())
    }, 60_000)
    return () => {
      clearInterval(id)
    }
  }, [])
  return now
}

function NotificationList() {
  const entries = useNotifications((s) => s.entries)
  const now = useNow()
  return (
    <ul data-testid="notification-list" className="max-h-[50vh] overflow-y-auto py-1">
      {entries.length === 0 && (
        <li className="text-muted px-3 py-4 text-center">No notifications</li>
      )}
      {entries.map((e) => (
        <li key={e.id}>
          <button
            type="button"
            data-testid="notification-item"
            disabled={!e.open}
            onClick={() => {
              setNotificationsOpen(false)
              e.open?.()
            }}
            className="hover:bg-list-hover flex w-full items-start gap-2 px-3 py-1.5 text-left disabled:hover:bg-transparent"
          >
            <Codicon name={ICON[e.kind]} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="text-fg-strong block truncate">{e.title}</span>
              {e.body !== undefined && <span className="text-muted block truncate">{e.body}</span>}
            </span>
            <span className="text-muted shrink-0 text-[11px]">{timeAgo(e.at, now)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The status bar's bell: unread count, and the session's notifications in a popover. */
export function NotificationBell() {
  const solo = useWorkspace((s) => s.mode === 'solo')
  const open = useUi((s) => s.notificationsOpen)
  const unread = useNotifications((s) => unreadCount(s.entries))
  const dnd = useNotifications((s) => s.dnd)
  const hasEntries = useNotifications((s) => s.entries.length > 0)

  // Everything shown while the list is open counts as read.
  useEffect(() => {
    if (open && unread > 0) markNotificationsRead()
  }, [open, unread])

  if (solo) return null
  const icon = dnd ? 'bell-slash' : unread > 0 ? 'bell-dot' : 'bell'
  const label =
    unread > 0
      ? `Notifications (${String(unread)} unread)`
      : dnd
        ? 'Notifications (do not disturb)'
        : 'Notifications'

  return (
    <Popover.Root open={open} onOpenChange={setNotificationsOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          data-testid="notification-bell"
          className="hover:bg-status-hover flex h-full items-center gap-1 px-2 whitespace-nowrap"
        >
          <Codicon name={icon} />
          {unread > 0 && <span>{unread}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="bg-widget text-fg border-widget-border z-50 flex w-80 max-w-[calc(100vw-16px)] flex-col rounded-[5px] border text-xs shadow-lg"
        >
          <div className="border-widget-border flex items-center justify-between border-b px-3 py-1.5">
            <span className="text-fg-strong text-[11px] font-bold uppercase">Notifications</span>
            <button
              type="button"
              data-testid="notifications-clear"
              disabled={!hasEntries}
              onClick={clearNotifications}
              className="text-link hover:underline disabled:opacity-40 disabled:hover:no-underline"
            >
              Clear all
            </button>
          </div>
          <NotificationList />
          <div className="border-widget-border flex flex-col gap-1.5 border-t px-3 py-2">
            <label className="flex items-center gap-2" htmlFor="notifications-dnd">
              <input
                id="notifications-dnd"
                data-testid="notifications-dnd"
                type="checkbox"
                checked={dnd}
                onChange={(e) => {
                  setDnd(e.target.checked)
                }}
              />
              Do not disturb
            </label>
            <BrowserNotificationsSwitch id="notifications-browser" />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
