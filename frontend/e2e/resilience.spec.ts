import { expect, login, test } from './helpers'

test.describe('failures', () => {
  test('when the database cannot be read, nothing is wiped and the user is told', async ({ page, sb }) => {
    const u = sb.addUser('a@example.test')
    sb.rows('tasks').push({ id: '20000000-0000-4000-8000-000000000001', workspace_id: u.workspaceId, title: 'Precious task', description: '', status: 'backlog', priority: 'medium', due_date: null, due_time: null, timezone: 'UTC', note_id: null, source_block_id: null, source_text: null, created_at: '2026-01-01T00:00:00Z', completed_at: null })
    sb.failTables.add('notes')
    await page.goto('/login')
    await page.getByLabel('Email').fill('a@example.test')
    await page.getByLabel('Password', { exact: true }).fill('Password123!')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText("Couldn't load your saved workspace.")).toBeVisible({ timeout: 15_000 })
    expect(sb.log.filter((l) => l.method === 'DELETE'), 'no delete may be sent before the workspace loaded').toEqual([])
    expect(sb.log.filter((l) => l.method === 'POST' || l.method === 'PATCH'), 'no write may be sent before the workspace loaded').toEqual([])
    expect(sb.count('tasks')).toBe(1)
  })
  test('the app keeps working offline (no crash) and reports no page errors', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await login(page, 'a@example.test')
    sb.offline = true
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Offline task')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.goto('/tasks/all')
    await expect(page.getByText('Offline task').first()).toBeVisible()
    await page.waitForTimeout(2500)
    expect(errors).toEqual([])
    sb.offline = false
  })
  test('a failing write is retried later and never loses the local record', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    sb.failTables.add('tasks')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Retry me')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.waitForTimeout(3000)
    expect(sb.count('tasks')).toBe(0)
    await page.goto('/tasks/all')
    await expect(page.getByText('Retry me').first()).toBeVisible() // still safe in the browser
    sb.failTables.delete('tasks')
    await expect.poll(() => sb.count('tasks', (r) => r.title === 'Retry me'), { timeout: 40_000 }).toBe(1) // automatic retry
  })
  test('no Content-Security-Policy violations and no console errors across the signed-in pages', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    const problems: string[] = []
    page.on('console', (m) => { if (m.type() === 'error' || /content security policy/i.test(m.text())) problems.push(m.text()) })
    page.on('pageerror', (e) => problems.push(e.message))
    await login(page, 'a@example.test')
    for (const p of ['/', '/notes', '/tasks/all', '/calendar', '/reminders', '/notifications', '/assistant', '/settings']) { await page.goto(p); await page.waitForLoadState('networkidle') }
    expect(problems).toEqual([])
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/)
  })
})
