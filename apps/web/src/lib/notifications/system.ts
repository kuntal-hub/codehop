/*
 * Browser (system) notifications. Codehop uses no push service, so these only appear while a
 * Codehop tab is open, typically in the background. Desktop browsers take `new Notification`;
 * Android Chrome throws on it and needs the service worker's showNotification instead, whose
 * clicks come back from public/sw-notify.js as a message.
 */

export type BrowserPermission = 'granted' | 'denied' | 'default' | 'unsupported'

const ICON = '/icons/icon-192.png'
const CLICK_MESSAGE = 'codehop:notification-click'

/** Live page notifications by tag, so a dismissed toast can close its notification too. */
const open = new Map<string, Notification>()
/** Click handlers of service-worker notifications, by notification id. */
const swClicks = new Map<string, () => void>()

function api(): typeof Notification | undefined {
  // Missing in some browsers (iPhone Safari outside the installed app) and in tests.
  return (globalThis as { Notification?: typeof Notification | null }).Notification ?? undefined
}

export function browserPermission(): BrowserPermission {
  return api()?.permission ?? 'unsupported'
}

/** Asks the browser (must run from a click). Resolves to the resulting permission. */
export async function requestBrowserPermission(): Promise<BrowserPermission> {
  const n = api()
  if (!n) return 'unsupported'
  if (n.permission !== 'default') return n.permission
  try {
    return await n.requestPermission()
  } catch {
    return browserPermission()
  }
}

/** The person is looking at this page (visible and focused). */
export function pageActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus()
}

export function showSystemNotification(o: {
  id: string
  title: string
  body?: string
  tag?: string
  onClick?: () => void
}): void {
  const n = api()
  if (n?.permission !== 'granted') return
  const options: NotificationOptions = {
    icon: ICON,
    ...(o.body !== undefined ? { body: o.body } : {}),
    ...(o.tag !== undefined ? { tag: o.tag } : {}),
  }
  try {
    const shown = new n(o.title, options)
    shown.onclick = () => {
      window.focus()
      shown.close()
      o.onClick?.()
    }
    if (o.tag !== undefined) {
      shown.onclose = () => {
        if (open.get(o.tag ?? '') === shown) open.delete(o.tag ?? '')
      }
      open.set(o.tag, shown)
    }
  } catch {
    // Android Chrome: only the service worker may show notifications. No worker (dev): skip.
    const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
    if (!sw?.controller) return
    if (o.onClick) swClicks.set(o.id, o.onClick)
    void sw.ready
      .then((reg) => reg.showNotification(o.title, { ...options, data: { id: o.id } }))
      .catch(() => {
        swClicks.delete(o.id)
      })
  }
}

export function closeSystemNotification(tag: string): void {
  open.get(tag)?.close()
  open.delete(tag)
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
  if (!sw?.controller) return
  void sw.ready
    .then((reg) => reg.getNotifications({ tag }))
    .then((list) => {
      for (const shown of list) shown.close()
    })
    .catch(() => undefined)
}

/** Runs the click handler of a service-worker notification when the worker reports the click. */
export function initSystemNotifications(): void {
  // Absent on insecure origins and in some browsers, despite the DOM types.
  ;(navigator.serviceWorker as ServiceWorkerContainer | undefined)?.addEventListener(
    'message',
    (e: MessageEvent) => {
      const data = e.data as { type?: unknown; id?: unknown } | null
      if (data?.type !== CLICK_MESSAGE || typeof data.id !== 'string') return
      const run = swClicks.get(data.id)
      swClicks.delete(data.id)
      run?.()
    },
  )
}
