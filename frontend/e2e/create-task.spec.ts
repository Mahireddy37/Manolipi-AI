import { expect, login, test } from './helpers'

test('creating a task keeps the page steady, shows a toast and never opens Task Details', async ({ page, sb }) => {
  sb.addUser('c@example.test')
  await login(page, 'c@example.test')
  await page.goto('/tasks/all')
  await page.getByRole('button', { name: 'New task' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('New task')).toBeVisible()
  await dialog.getByLabel('Title').fill('Flicker test')

  // Record every dialog title that ever appears, and the URL, to catch flashes.
  await page.evaluate(() => {
    const w = window as unknown as { __seen: string[] }
    w.__seen = []
    new MutationObserver(() => {
      document.querySelectorAll('[role=dialog]').forEach((d) => w.__seen.push(d.textContent?.slice(0, 20) ?? ''))
    }).observe(document.body, { childList: true, subtree: true })
  })
  const btn = dialog.getByRole('button', { name: 'Create task' })
  await btn.dblclick()
  await expect(page.getByText('Task created successfully.')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(/\/tasks\/all$/)
  const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)
  expect(seen.some((t) => t.includes('Task details'))).toBe(false)
  await expect(page.getByText('Flicker test')).toHaveCount(1)
  await expect(page.getByRole('link', { name: /^All 1$/ })).toBeVisible()
  await expect.poll(() => sb.count('tasks', (r) => r.title === 'Flicker test')).toBe(1)

  // Task Details opens only on explicit click.
  await page.getByText('Flicker test').click()
  await expect(page.getByRole('dialog').getByText('Task details')).toBeVisible()
})
