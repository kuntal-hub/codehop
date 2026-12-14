// Codehop works only online: this service worker caches nothing and has no fetch handler, so every
// request goes to the network as if it weren't there. It exists only so that browsers which still
// look for one offer to install the app.
self.addEventListener('install', () => {
  void self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
