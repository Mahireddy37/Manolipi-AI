import { expect, login, test } from './helpers'
import { API } from './fakeSupabase'

// Sign out from the sidebar: instant, lands on the public landing page, and nothing signed-in can be reached afterwards.
test.describe('sign out', () => {
  test.beforeEach(({ sb }) => { sb.addUser('a@example.test') })

  test('goes straight to the landing page without waiting for the network, and Back never reopens the app', async ({ page, context }) => {
    await login(page, 'a@example.test')
    await page.goto('/notes')
    await page.getByRole('link', { name: 'Tasks' }).click()
    await expect(page).toHaveURL(/\/tasks/)
    // Supabase's logout and the backend hang: sign-out must not wait for either.
    await context.route('**/auth/v1/logout**', () => { /* never answers */ })
    await context.route(`${API}/**`, () => { /* backend asleep */ })
    const started = Date.now()
    await page.getByTitle('Sign out').click()
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible()
    expect(Date.now() - started).toBeLessThan(1500)
    await expect(page).toHaveURL(/localhost:4173\/$/)
    await expect(page.getByText('Loading…')).toHaveCount(0)
    expect(await page.evaluate(() => sessionStorage.getItem('mindflow.session.v1'))).toBeNull()

    for (let i = 0; i < 3; i++) { // every earlier signed-in page in the history
      await page.goBack().catch(() => undefined)
      await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks' })).toHaveCount(0)
    }
    await page.goForward().catch(() => undefined)
    await expect(page.getByRole('link', { name: 'Tasks', exact: true })).toHaveCount(0)
  })

  test('the session is revoked in the background, Sign in opens /login, and signing in again lands on the dashboard', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    await page.getByTitle('Sign out').click()
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible()
    await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((k) => /^sb-.*auth-token/.test(k)).length)).toBe(0)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible() // "/" stays the landing page after a refresh
    await page.getByRole('link', { name: 'Sign In' }).first().click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByLabel('Email').fill('a@example.test')
    await page.getByLabel('Password', { exact: true }).fill('Password123!')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/localhost:4173\/$/)
    await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i }).first()).toBeVisible()
    void sb
  })
})
