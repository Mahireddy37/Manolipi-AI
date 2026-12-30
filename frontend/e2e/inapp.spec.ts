import { expect, login, test } from './helpers'
import type { FakeSupabase } from './fakeSupabase'

const uid = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = '2026-06-01T09:00:00Z'

function seed(sb: FakeSupabase, ws: string, reminders = 1, linked = 0) {
  sb.rows('tasks').push({ id: uid(1), workspace_id: ws, title: 'Rent task', description: '', status: 'backlog', priority: 'medium', due_date: '2026-12-31', due_time: null, timezone: 'Asia/Kolkata', note_id: null, source_block_id: null, source_text: null, created_at: T, completed_at: null, updated_at: T, revision: 1 })
  for (let i = 0; i < reminders; i++) {
    sb.rows('reminders').push({ id: uid(100 + i), workspace_id: ws, title: i === linked ? 'Pay rent' : `Filler reminder ${i}`, task_id: i === linked ? uid(1) : null, note_id: null, event_id: null, schedule_local: '2027-01-01T09:00:00', timezone: 'Asia/Kolkata', repeat: 'none', channel: 'in_app', enabled: true, disabled_by_task: false, fired_once: false, next_fire_at: '2027-01-01T03:30:00Z', version: 1, created_at: T, updated_at: T })
  }
}
const notif = (n: number, ws: string, o: Record<string, unknown> = {}) => ({ id: uid(500 + n), workspace_id: ws, kind: 'reminder', category: 'reminder', title: `Due ${n}`, body: 'Reminder due', link_path: '/reminders', delivered_at: new Date().toISOString(), state: 'delivered', snooze_until: null, seen_at: null, push_state: 'no_subscription', device_receipt: null, device_receipt_at: null, ...o })

test.describe('linked task opens in place', () => {
  test('Reminders: Open linked task shows Task details on /reminders; Save, Cancel and Close stay there and the reminder reflects the change', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    seed(sb, sb.ofUser('a@example.test').workspaceId, 30)
    await login(page, 'a@example.test')
    await page.goto('/reminders')
    await page.getByRole('button', { name: 'Open linked task' }).click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByRole('heading', { name: 'Task details' })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/reminders')
    expect(new URL(page.url()).search).toBe('')
    await dlg.getByLabel('Title').fill('Rent task renamed')
    await dlg.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe('/reminders')
    await expect(page.getByText('Task: Rent task renamed')).toBeVisible() // the reminder shows the updated task straight away
    await expect.poll(() => sb.rows('tasks')[0].title).toBe('Rent task renamed')
    for (const way of ['Cancel', 'Close dialog']) {
      await page.getByRole('button', { name: 'Open linked task' }).click()
      await page.getByRole('dialog').getByRole('button', { name: way, exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(new URL(page.url()).pathname).toBe('/reminders')
    }
  })

  test('the scroll position is kept when the task window opens and closes', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    seed(sb, sb.ofUser('a@example.test').workspaceId, 40, 30) // the linked reminder is far down the list
    await login(page, 'a@example.test')
    await page.goto('/reminders')
    const btn = page.getByRole('button', { name: 'Open linked task' })
    await btn.scrollIntoViewIfNeeded()
    const top = () => page.evaluate(() => Array.from(document.querySelectorAll('main, [data-scroll], html')).reduce((a, e) => a + e.scrollTop, 0))
    const before = await top()
    expect(before).toBeGreaterThan(200)
    await btn.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(Math.abs((await top()) - before)).toBeLessThan(40)
  })

  test('Notifications: View task and View reminder open here without leaving /notifications', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    const ws = sb.ofUser('a@example.test').workspaceId
    seed(sb, ws, 1)
    sb.rows('notifications').push(notif(1, ws, { title: 'Pay rent', link_path: `/tasks/all?task=${uid(1)}` }))
    await login(page, 'a@example.test')
    await page.goto('/notifications')
    await page.getByRole('button', { name: 'View task' }).click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Task details' })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/notifications')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'View reminder' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/notifications')
  })
})

test.describe('in-app notifications', () => {
  test('a new notification pops up on whatever page is open, raises the badge, lands in history, and never pops up twice', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    const ws = sb.ofUser('a@example.test').workspaceId
    await login(page, 'a@example.test')
    await page.goto('/calendar')
    await expect.poll(() => sb.joinedChannels).toBe(2)
    const row = notif(1, ws)
    sb.rows('notifications').push(row)
    sb.broadcast('notifications', 'INSERT', [row], null)
    sb.broadcast('notifications', 'INSERT', [row], null) // delivered twice (reconnect, second tab)
    await expect(page.getByText('Due 1 · Reminder due')).toHaveCount(1, { timeout: 8000 })
    await expect(page.getByLabel('1 unseen')).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(page.getByText('Due 1 · Reminder due')).toHaveCount(1)
    await page.getByRole('link', { name: /Notifications/ }).first().click()
    await expect(page.getByText('Due 1').first()).toBeVisible()
    await page.getByRole('button', { name: 'Mark as read' }).click()
    await expect(page.getByLabel('1 unseen')).toHaveCount(0)
  })

  test('works with browser notification permission denied, and a missed notification is waiting after reopening', async ({ page, sb }) => {
    await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied', configurable: true }))
    sb.addUser('a@example.test')
    const ws = sb.ofUser('a@example.test').workspaceId
    sb.rows('notifications').push(notif(2, ws, { title: 'Missed while closed', delivered_at: new Date(Date.now() - 3600_000).toISOString() }))
    await login(page, 'a@example.test')
    await expect(page.getByLabel('1 unseen')).toBeVisible() // the badge is there as soon as the app opens
    await page.goto('/notifications')
    await expect(page.getByText('Missed while closed').first()).toBeVisible()
    await expect.poll(() => sb.joinedChannels).toBe(2) // the reloaded page is listening again
    const row = notif(3, ws)
    sb.rows('notifications').push(row)
    sb.broadcast('notifications', 'INSERT', [row], null)
    await expect(page.getByText('Due 3 · Reminder due')).toHaveCount(1, { timeout: 8000 }) // still pops up with permission denied
  })

  test('when live updates are unavailable the notification still arrives through the fallback refresh', async ({ page, sb }) => {
    test.setTimeout(90_000)
    sb.realtimeRefuses = true
    sb.addUser('a@example.test')
    const ws = sb.ofUser('a@example.test').workspaceId
    await login(page, 'a@example.test')
    sb.rows('notifications').push(notif(4, ws)) // no broadcast at all
    await expect(page.getByText('Due 4 · Reminder due')).toHaveCount(1, { timeout: 45_000 })
    await expect(page.getByLabel('1 unseen')).toBeVisible()
  })
})
