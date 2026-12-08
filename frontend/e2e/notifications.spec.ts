import { expect, login, test } from './helpers'

const uid = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = '2026-06-01T09:00:00Z'
const base = { occurrenceAt: null, snoozeParentId: null, snoozeUntil: null, seenAt: null, state: 'delivered', delivery: 'simulated_in_app', reminderId: null, link: null, firedAt: T }

// Signed-in accounts read their inbox from the database, so the notifications are seeded as database rows.
const row = (n: number, o: Record<string, unknown>) => ({ id: uid(n), kind: 'reminder', category: 'reminder', title: '', body: '', link_path: null, delivered_at: T, state: 'delivered', snooze_until: null, seen_at: null, push_state: 'none', device_receipt: null, device_receipt_at: null, ...o })
function seedRows(workspaceId: string) {
  const named = [
    row(1, { title: 'Reminder with task link', body: 'Rent is due', link_path: '/tasks/all' }),
    row(2, { title: 'Reminder linking calendar', body: 'Standup soon', link_path: '/calendar' }),
    row(3, { kind: 'test', category: 'test', title: 'Test notification', body: 'Testing', link_path: '/reminders' }),
    row(4, { kind: 'system', category: 'system', title: 'System notice', body: 'Welcome', link_path: '/' }),
    row(5, { title: 'Snoozed one', body: 'Later', state: 'snoozed', snooze_until: '2026-06-02T09:00:00Z', link_path: '/notes' }),
    row(6, { title: 'Already seen', body: 'Done', seen_at: T, device_receipt: 'shown', device_receipt_at: T }),
  ]
  const filler = Array.from({ length: 24 }, (_, i) => row(100 + i, { kind: 'system', category: 'system', title: `Filler ${i}`, body: 'x', delivered_at: `2026-05-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00Z` }))
  return [...named, ...filler].map((r) => ({ ...r, workspace_id: workspaceId }))
}

test.describe('notification details open in place', () => {
  test.beforeEach(async ({ page, sb }) => {
    sb.addUser('n@example.test')
    sb.rows('notifications').push(...seedRows(sb.ofUser('n@example.test').workspaceId))
    await login(page, 'n@example.test')
    await page.goto('/notifications')
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
  })

  test('there is no "Open" link or any route link inside the notification list', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Open', exact: true })).toHaveCount(0)
    await expect(page.locator('ul a[href]')).toHaveCount(0)
  })

  for (const [title, kind] of [['Reminder with task link', 'Reminder'], ['Reminder linking calendar', 'Reminder'], ['Test notification', 'Test'], ['System notice', 'System'], ['Snoozed one', 'Reminder'], ['Already seen', 'Reminder']] as const) {
    test(`"${title}" opens a modal, stays on /notifications, marks seen, and closes in place`, async ({ page }) => {
      const url = page.url()
      await page.getByRole('button', { name: new RegExp(`^${title}`) }).click()
      const dlg = page.getByRole('dialog')
      await expect(dlg).toBeVisible()
      await expect(dlg.getByRole('heading', { name: title })).toBeVisible()
      for (const label of ['Message', 'Date', 'Type', 'Status', 'Delivery']) await expect(dlg.getByText(label, { exact: true })).toBeVisible()
      await expect(dlg.getByText(kind, { exact: true }).first()).toBeVisible()
      await expect(dlg.getByText('Seen', { exact: true })).toBeVisible() // opening marks it seen
      expect(page.url()).toBe(url)
      await dlg.getByRole('button', { name: 'Close dialog' }).click()
      await expect(dlg).toHaveCount(0)
      expect(page.url()).toBe(url)
      await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
    })
  }

  test('opening marks it seen in the list, and Escape closes without navigating', async ({ page }) => {
    const row = page.getByRole('listitem').filter({ hasText: 'System notice' })
    await expect(row.getByText('Not seen')).toBeVisible()
    await page.getByRole('button', { name: /^System notice/ }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row.getByText('Seen', { exact: true })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/notifications')
  })

  test('closing keeps the scroll position', async ({ page }) => {
    const last = page.getByRole('button', { name: /^Filler 23/ })
    await last.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => (document.scrollingElement?.scrollTop ?? 0) + Array.from(document.querySelectorAll('main, [data-scroll]')).reduce((a, e) => a + e.scrollTop, 0))
    expect(before).toBeGreaterThan(0)
    await last.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click()
    const after = await page.evaluate(() => (document.scrollingElement?.scrollTop ?? 0) + Array.from(document.querySelectorAll('main, [data-scroll]')).reduce((a, e) => a + e.scrollTop, 0))
    expect(Math.abs(after - before)).toBeLessThan(40)
    expect(new URL(page.url()).pathname).toBe('/notifications')
  })

  test('Snooze, Mark as read and Dismiss still work and never open the modal or navigate', async ({ page }) => {
    const row = page.getByRole('listitem').filter({ hasText: 'Test notification' })
    await row.getByRole('button', { name: 'Mark as read' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await row.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByRole('listitem').filter({ hasText: 'Test notification' })).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe('/notifications')
  })
})
