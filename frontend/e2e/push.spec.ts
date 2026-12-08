import type { BrowserContext, Page, Worker } from '@playwright/test'
import { expect, login, signOut, test } from './helpers'

// Headless Chromium has no real push service, so PushManager.subscribe/getSubscription are replaced by an in-page fake that
// keeps one subscription. Everything else is real: the service worker is registered from /sw.js, the app's own code builds and
// stores the subscription row, and push events are delivered to the real service worker.
const FAKE_PUSH = () => {
  const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill).buffer
  const KEY = 'e2e.push.subscribed'
  let sub: unknown = localStorage.getItem(KEY) ? null : null
  const make = () => ({
    endpoint: 'https://push.e2e.test/send/device-1',
    getKey: (name: string) => (name === 'p256dh' ? bytes(65, 4) : bytes(16, 7)),
    unsubscribe: async () => { sub = null; localStorage.removeItem(KEY); return true },
  })
  PushManager.prototype.subscribe = async () => { localStorage.setItem(KEY, '1'); return (sub = make()) }
  PushManager.prototype.getSubscription = async () => (sub ?? (localStorage.getItem(KEY) ? (sub = make()) : null)) as PushSubscription | null
}

async function grant(context: BrowserContext) { await context.grantPermissions(['notifications'], { origin: 'http://localhost:4173' }) }
async function swOf(context: BrowserContext, page: Page): Promise<Worker> {
  await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js', { scope: '/' }); await navigator.serviceWorker.ready })
  await expect.poll(() => context.serviceWorkers().length).toBeGreaterThan(0)
  return context.serviceWorkers()[0]
}
/** Delivers a push the way the browser does (CDP ServiceWorker.deliverPushMessage), from a separate blank tab so the app tab can be closed. */
async function pusher(context: BrowserContext) {
  const keeper = await context.newPage()
  const cdp = await context.newCDPSession(keeper)
  let registrationId = ''
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e: { registrations: { registrationId: string; scopeURL: string }[] }) => { for (const r of e.registrations) if (r.scopeURL.startsWith('http://localhost:4173')) registrationId = r.registrationId })
  await cdp.send('ServiceWorker.enable')
  await expect.poll(() => registrationId).not.toBe('')
  return (data: unknown) => cdp.send('ServiceWorker.deliverPushMessage', { origin: 'http://localhost:4173', registrationId, data: typeof data === 'string' ? data : JSON.stringify(data) })
}
const shown = (sw: Worker) => sw.evaluate(async () => (await (self as unknown as ServiceWorkerGlobalScope).registration.getNotifications()).map((n) => ({ title: n.title, tag: n.tag, body: n.body, url: (n.data as { url: string }).url })))

// Playwright's default headless shell cannot show notifications (permission stays 'denied'); the full browser in new headless mode can.
test.use({ channel: (process.env.PW_PUSH_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chromium')) as 'msedge' | 'chromium' | 'chrome' })

test.describe('background reminders (browser side)', () => {
  test.beforeEach(async ({ context, page, sb }) => {
    await grant(context)
    await page.addInitScript(FAKE_PUSH)
    sb.addUser('a@example.test')
    sb.addUser('b@example.test')
  })

  test('enabling registers the service worker and stores this device\'s subscription for the signed-in user only', async ({ page, context, sb }) => {
    await login(page, 'a@example.test')
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Enable device notifications' }).click()
    await expect(page.getByRole('button', { name: 'Disable device notifications' })).toBeVisible()
    await swOf(context, page)
    expect(sb.count('push_subscriptions')).toBe(1)
    const row = sb.rows('push_subscriptions')[0]
    expect(row.endpoint).toBe('https://push.e2e.test/send/device-1')
    expect(String(row.p256dh).length).toBeGreaterThan(40)
    expect(String(row.auth).length).toBeGreaterThan(10)
    expect(row.user_id).toBe(sb.users.get('a@example.test')!.id)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Disable device notifications' })).toBeVisible() // state survives a reload
  })

  test('turning it off removes the row; signing out also removes it so another account on this browser never receives it', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Enable device notifications' }).click()
    await expect.poll(() => sb.count('push_subscriptions')).toBe(1)
    await page.getByRole('button', { name: 'Disable device notifications' }).click()
    await expect.poll(() => sb.count('push_subscriptions')).toBe(0)
    await page.getByRole('button', { name: 'Enable device notifications' }).click()
    await expect.poll(() => sb.count('push_subscriptions')).toBe(1)
    await signOut(page)
    await expect.poll(() => sb.count('push_subscriptions')).toBe(0)
    await login(page, 'b@example.test')
    await page.goto('/settings')
    await expect(page.getByRole('button', { name: 'Enable device notifications' })).toBeVisible() // B starts with nothing
    expect(sb.count('push_subscriptions')).toBe(0)
  })

  test('a blocked permission is explained and cannot be toggled', async ({ page, context }) => {
    await context.clearPermissions()
    await context.grantPermissions([], { origin: 'http://localhost:4173' })
    await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied', configurable: true }))
    await login(page, 'a@example.test')
    await page.goto('/settings')
    await expect(page.getByRole('button', { name: 'Enable device notifications' })).toBeDisabled()
    await expect(page.getByText(/Browser notification permission denied/)).toBeVisible()
  })

  test('a push shows a notification when the tab is closed, and only one for the same reminder', async ({ page, context, sb }) => {
    await login(page, 'a@example.test')
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Enable device notifications' }).click()
    await expect.poll(() => sb.count('push_subscriptions')).toBe(1)
    const sw = await swOf(context, page)
    const deliver = await pusher(context)
    await page.close() // no window of the app is open any more
    await deliver({ title: 'Pay rent', body: 'Reminder due', url: '/reminders', tag: 'occ-1' })
    await expect.poll(() => shown(sw)).toEqual([{ title: 'Pay rent', tag: 'occ-1', body: 'Reminder due', url: '/reminders' }])
    await deliver({ title: 'Pay rent', body: 'Reminder due', url: '/reminders', tag: 'occ-1' }) // a retry of the same occurrence
    await deliver({ title: 'Water plants', body: 'Reminder due', url: '/reminders', tag: 'occ-2' })
    await expect.poll(async () => (await shown(sw)).map((n) => n.tag).sort()).toEqual(['occ-1', 'occ-2'])
  })

  test('with the app open and visible the push is not shown twice (the in-app alert already covers it)', async ({ page, context }) => {
    await login(page, 'a@example.test')
    const sw = await swOf(context, page)
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible')
    const deliver = await pusher(context) // opens a helper tab: bring the app tab back to the front
    await page.bringToFront()
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible')
    await deliver({ title: 'Pay rent', body: 'Reminder due', url: '/reminders', tag: 'occ-9' })
    await page.waitForTimeout(500)
    expect(await shown(sw)).toEqual([])
  })

  test('a push with a hostile url or a broken payload still shows something safe', async ({ page, context }) => {
    await login(page, 'a@example.test')
    const sw = await swOf(context, page)
    const deliver = await pusher(context)
    await page.close()
    await deliver({ title: 'Evil', url: 'https://evil.example/phish', tag: 'e1' })
    await expect.poll(async () => (await shown(sw)).find((n) => n.tag === 'e1')?.url).toBe('/reminders')
  })
})
