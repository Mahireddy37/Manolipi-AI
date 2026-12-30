import { addTaskViaCapture, expect, login, test } from './helpers'

// Runs against the fake Supabase, whose Realtime endpoint speaks enough of the protocol to join channels and deliver the same
// change messages the database trigger sends. Real-server behaviour (policies, partitions, tokens) is covered separately:
// backend/tests/realtime-notifications.test.js (real Postgres) and the production checks in docs/production-readiness-report.md.
const PILL = /Live updates paused|Offline/

test.describe('live updates', () => {
  test.beforeEach(({ sb }) => { sb.addUser('a@example.test') })

  test('connects once after sign-in with no status notice, and never opens a second connection while moving between pages', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    await expect.poll(() => sb.joinedChannels).toBe(2) // the workspace channel and the account channel, nothing more
    for (const p of ['/notes', '/tasks/all', '/calendar', '/settings', '/']) { await page.goto(p); await page.waitForLoadState('networkidle') }
    await expect.poll(() => sb.joinedChannels).toBe(2)
    await expect(page.getByRole('status').filter({ hasText: PILL })).toHaveCount(0)
  })

  test('a change made in one tab appears in the other without a reload', async ({ context, page, sb }) => {
    await login(page, 'a@example.test')
    const other = await context.newPage() // already signed in: tabs share the session
    await other.goto('/tasks/all')
    await expect.poll(() => sb.joinedChannels).toBe(4)
    await addTaskViaCapture(page, 'Written in the first tab')
    await expect(other.getByText('Written in the first tab').first()).toBeVisible({ timeout: 8000 })
  })

  test('no live connection on the landing, login and legal pages', async ({ page, sb }) => {
    for (const p of ['/', '/login', '/privacy-policy', '/terms-and-conditions']) { await page.goto(p); await page.waitForLoadState('networkidle') }
    expect(sb.joinedChannels).toBe(0)
  })

  test('after a dropped connection the app reconnects by itself, catches up and shows no lasting warning', async ({ context, page, sb }) => {
    await login(page, 'a@example.test')
    const other = await context.newPage() // already signed in: tabs share the session
    await other.goto('/tasks/all')
    await expect.poll(() => sb.joinedChannels).toBe(4)
    sb.dropRealtime()
    await expect.poll(() => sb.joinedChannels, { timeout: 25_000 }).toBe(4) // both tabs joined again
    await addTaskViaCapture(page, 'After the reconnect')
    await expect(other.getByText('After the reconnect').first()).toBeVisible({ timeout: 8000 })
    await expect(other.getByRole('status').filter({ hasText: PILL })).toHaveCount(0)
  })

  test('going offline shows a notice at once and it disappears when the network returns; saving locally keeps working', async ({ context, page }) => {
    await login(page, 'a@example.test')
    await context.setOffline(true)
    await expect(page.getByRole('status').filter({ hasText: 'Offline' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Saved while offline')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByRole('textbox', { name: 'Quick capture' })).toHaveValue('') // accepted locally, nothing blocked
    await context.setOffline(false)
    await expect(page.getByRole('status').filter({ hasText: PILL })).toHaveCount(0, { timeout: 15_000 })
  })

  test('when the server refuses the channels the app keeps working and refreshes by itself; the notice clears once they are accepted', async ({ context, page, sb }) => {
    test.setTimeout(120_000)
    sb.realtimeRefuses = true
    await login(page, 'a@example.test')
    await expect(page.getByRole('status').filter({ hasText: 'Live updates paused' })).toBeVisible({ timeout: 25_000 })
    // ordinary work is unaffected
    await addTaskViaCapture(page, 'Works without live updates')
    await page.goto('/tasks/all')
    await expect(page.getByText('Works without live updates').first()).toBeVisible()
    // the server is fixed: the app joins without a reload and the notice goes away
    sb.realtimeRefuses = false
    await expect.poll(() => sb.joinedChannels, { timeout: 40_000 }).toBe(2)
    await expect(page.getByRole('status').filter({ hasText: 'Live updates paused' })).toHaveCount(0, { timeout: 5000 })
    void context
  })
})
