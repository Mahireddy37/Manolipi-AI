// MindFlow service worker: shows reminder notifications pushed by the backend worker while the app tab is closed.
// It caches nothing (no offline mode), so it can never serve stale app code or another account's data.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* malformed payload: show a generic reminder */ }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 200) : 'MindFlow reminder'
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/reminders'
  event.waitUntil((async () => {
    // The open, visible app already shows its own in-app alert: don't notify twice.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (wins.some((w) => w.visibilityState === 'visible')) return
    await self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body.slice(0, 300) : 'Reminder due',
      tag: typeof data.tag === 'string' ? data.tag : undefined, // same occurrence → replaces, never stacks duplicates
      icon: '/favicon.svg',
      data: { url },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/reminders', self.location.origin).href
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) { if ('focus' in w) { await w.focus(); if ('navigate' in w) await w.navigate(target).catch(() => {}); return } }
    await self.clients.openWindow(target)
  })())
})
