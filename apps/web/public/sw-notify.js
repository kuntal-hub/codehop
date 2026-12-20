/* global self */
/*
 * Loaded into the service worker (workbox importScripts, see vite.config.ts). A click on a
 * notification shown through the worker (Android) brings Codehop to the front and tells the page
 * which notification was clicked, so it can open the right place.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const id = event.notification.data && event.notification.data.id
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const client = windows[0]
      if (!client) return self.clients.openWindow('/')
      return client.focus().then((focused) => {
        ;(focused || client).postMessage({ type: 'codehop:notification-click', id })
      })
    }),
  )
})
