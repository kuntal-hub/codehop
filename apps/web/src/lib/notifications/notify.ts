import { toast } from 'sonner'
import { ulid } from 'ulid'
import { pushEntry, useNotifications } from '@/store/notifications'
import { delivery, type NotificationKind } from './model'
import {
  browserPermission,
  closeSystemNotification,
  pageActive,
  showSystemNotification,
} from './system'

export interface NotifyInput {
  kind: NotificationKind
  title: string
  body?: string
  /** Replaces an earlier notification with this key; also the toast id and the browser tag. */
  key?: string
  durationMs?: number
  action?: { label: string; onClick: () => void }
  cancel?: { label: string; onClick: () => void }
  /** What clicking the list entry or the browser notification does. */
  open?: () => void
  /** Still toasts during do not disturb (invites and join requests, which expire). */
  urgent?: boolean
  /** Show a toast in the app (default true). */
  inApp?: boolean
  /** May become a browser notification while the page is in the background (default true). */
  system?: boolean
}

/** The one way events reach the user: listed, then toasted and/or shown by the browser. */
export function notify(input: NotifyInput): void {
  const { dnd, browser } = useNotifications.getState()
  const id = ulid()
  const how = delivery({
    pageActive: pageActive(),
    dnd,
    urgent: input.urgent ?? false,
    inApp: input.inApp ?? true,
    wantsSystem: input.system ?? true,
    systemAllowed: browser && browserPermission() === 'granted',
  })
  pushEntry({
    id,
    kind: input.kind,
    title: input.title,
    at: Date.now(),
    read: false,
    ...(input.key !== undefined ? { key: input.key } : {}),
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.open !== undefined ? { open: input.open } : {}),
  })
  if (how.toast) {
    toast(input.title, {
      ...(input.key !== undefined ? { id: input.key } : {}),
      ...(input.body !== undefined ? { description: input.body } : {}),
      ...(input.durationMs !== undefined ? { duration: input.durationMs } : {}),
      ...(input.action !== undefined ? { action: input.action } : {}),
      ...(input.cancel !== undefined ? { cancel: input.cancel } : {}),
    })
  }
  if (how.system) {
    showSystemNotification({
      id,
      title: input.title,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.key !== undefined ? { tag: input.key } : {}),
      ...(input.open !== undefined ? { onClick: input.open } : {}),
    })
  }
}

/** Takes a notification's toast and browser notification away (it stays in the list). */
export function dismissNotification(key: string): void {
  toast.dismiss(key)
  closeSystemNotification(key)
}
