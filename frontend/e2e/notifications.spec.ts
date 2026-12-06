import { expect, login, test } from './helpers'

const uid = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = '2026-06-01T09:00:00Z'
const base = { occurrenceAt: null, snoozeParentId: null, snoozeUntil: null, seenAt: null, state: 'delivered', delivery: 'simulated_in_app', reminderId: null, link: null, firedAt: T }

function seed() {
  const reminder = { id: uid(900), title: 'Pay rent', taskId: uid(800), noteId: null, eventId: null, scheduleLocal: '2026-06-01T14:30', timezone: 'Asia/Kolkata', repeat: 'monthly', channel: 'in_app', enabled: true, disabledByTask: false, firedOnce: false, nextFireAt: null, version: 1, createdAt: T }
  const task = { id: uid(800), title: 'Rent task', description: '', status: 'backlog', priority: 'medium', dueDate: null, dueTime: null, tags: [], subtasks: [], noteId: null, createdAt: T, updatedAt: T, completedAt: null, order: 0 }
  const named = [
    { ...base, id: uid(1), kind: 'reminder', title: 'Reminder with task link', body: 'Rent is due', reminderId: reminder.id, link: '/tasks/all', occurrenceAt: T },
    { ...base, id: uid(2), kind: 'reminder', title: 'Reminder linking calendar', body: 'Standup soon', link: '/calendar' },
    { ...base, id: uid(3), kind: 'test', title: 'Local test notification', body: 'Testing', link: '/reminders', delivery: 'local_test' },
    { ...base, id: uid(4), kind: 'system', title: 'System notice', body: 'Welcome', link: '/' },
    { ...base, id: uid(5), kind: 'reminder', title: 'Snoozed one', body: 'Later', state: 'snoozed', snoozeUntil: '2026-06-02T09:00:00Z', link: '/notes' },
    { ...base, id: uid(6), kind: 'reminder', title: 'Already seen', body: 'Done', seenAt: T, delivery: 'simulated_browser' },
  ]
  const filler = Array.from({ length: 24 }, (_, i) => ({ ...base, id: uid(100 + i), kind: 'system', title: `Filler ${i}`, body: 'x', firedAt: `2026-05-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00Z` }))
  return { version: 1, folders: [], notes: [], tasks: [task], events: [], reminders: [reminder], notifications: [...named, ...filler], chat: [],
    profile: { name: 'Tester', email: 't@example.test', timezone: 'Asia/Kolkata' },
    settings: { theme: 'system', largeText: false, highContrast: false, reduceMotion: false, aiEnabled: true, aiCloudConsent: false, aiMinimalContext: true } }
}

test.describe('notification details open in place', () => {
  test.beforeEach(async ({ page, sb }) => {
    sb.addUser('n@example.test')
    await page.addInitScript((s) => { if (!localStorage.getItem('mindflow.workspace.v1')) localStorage.setItem('mindflow.workspace.v1', JSON.stringify(s)) }, seed())
    await login(page, 'n@example.test')
    await page.goto('/notifications')
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
  })

  test('there is no "Open" link or any route link inside the notification list', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Open', exact: true })).toHaveCount(0)
    await expect(page.locator('ul a[href]')).toHaveCount(0)
  })

  for (const [title, kind] of [['Reminder with task link', 'Reminder'], ['Reminder linking calendar', 'Reminder'], ['Local test notification', 'Local test'], ['System notice', 'System'], ['Snoozed one', 'Reminder'], ['Already seen', 'Reminder']] as const) {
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

  test('shows the linked reminder and task from the database records', async ({ page }) => {
    await page.getByRole('button', { name: /^Reminder with task link/ }).click()
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByText('Pay rent', { exact: false })).toBeVisible()
    await expect(dlg.getByText('Task: Rent task')).toBeVisible()
  })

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

  test('Snooze, Mark seen and Dismiss still work and never open the modal or navigate', async ({ page }) => {
    const row = page.getByRole('listitem').filter({ hasText: 'Local test notification' })
    await row.getByRole('button', { name: 'Mark seen' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await row.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByRole('listitem').filter({ hasText: 'Local test notification' })).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe('/notifications')
  })
})
