// Manolipi service worker: shows notifications pushed by the backend worker while the app tab is closed or in the background,
// and reports back that this device really received each one (the receipt is the only proof of device delivery; the push
// service accepting a message proves nothing about the device).
// It caches nothing (no offline mode), so it can never serve stale app code or another account's data.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// The receipt goes straight to the app's Supabase project (public key, no sign-in): it only carries the random per-notification
// token that arrived inside the encrypted push. Anything that does not look like that endpoint is ignored.
const RECEIPT_PATH = '/rest/v1/rpc/record_push_receipt'
function sendReceipt(r, kind) {
  try {
    if (!r || typeof r.token !== 'string' || typeof r.key !== 'string') return Promise.resolve()
    const u = new URL(r.url)
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.supabase.co') || u.pathname !== RECEIPT_PATH) return Promise.resolve()
    return fetch(u.href, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: r.key, authorization: `Bearer ${r.key}` },
      body: JSON.stringify({ p_token: r.token, p_kind: kind }),
    }).catch(() => undefined)
  } catch { return Promise.resolve() }
}

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* malformed payload: show a generic reminder */ }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 200) : 'Manolipi reminder'
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/reminders'
  event.waitUntil((async () => {
    // The open, visible app already shows its own in-app alert: don't notify twice.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (wins.some((w) => w.visibilityState === 'visible')) { await sendReceipt(data.receipt, 'app_open'); return }
    await self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body.slice(0, 300) : 'Reminder due',
      tag: typeof data.tag === 'string' ? data.tag : undefined, // same occurrence → replaces, never stacks duplicates
      icon: '/favicon.png',
      data: { url },
    })
    await sendReceipt(data.receipt, 'shown')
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
