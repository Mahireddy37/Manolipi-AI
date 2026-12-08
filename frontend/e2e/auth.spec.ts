import { DEMO_STRINGS, expect, login, signOut, test } from './helpers'

test.describe('unauthenticated visitors', () => {
  test('every protected route redirects to the sign-in page', async ({ page }) => {
    for (const path of ['/notes', '/notes/abc', '/tasks/all', '/calendar', '/reminders', '/notifications', '/assistant', '/settings', '/search']) {
      await page.goto(path)
      await expect(page, path).toHaveURL(/\/login$/)
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    }
  })
  test('public auth pages render', async ({ page }) => {
    for (const [path, heading] of [['/login', 'Sign in'], ['/register', 'Create your account'], ['/reset-password', 'Reset password']] as const) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: heading })).toBeVisible()
    }
  })
  test('wrong password and unconfirmed email show clear errors and never sign in', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    sb.addUser('new@example.test', 'Password123!', 'New', false)
    await page.goto('/login')
    await page.getByLabel('Email').fill('a@example.test')
    await page.getByLabel('Password', { exact: true }).fill('wrong-password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Incorrect email or password.')).toBeVisible()
    await page.getByLabel('Email').fill('new@example.test')
    await page.getByLabel('Password', { exact: true }).fill('Password123!')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Please confirm your email before signing in.')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })
  test('registration requires email confirmation before the app opens', async ({ page, sb }) => {
    await page.goto('/register')
    await page.getByLabel('Name').fill('Pat Test')
    await page.getByLabel('Email').fill('pat@example.test')
    await page.getByLabel('Password', { exact: true }).fill('Password123!')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByText('Check your inbox to confirm your account.')).toBeVisible()
    expect(sb.users.get('pat@example.test')?.confirmed).toBe(false)
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible() // signed out: the public landing page, never the app
  })
  test('password reset request always gives the same neutral answer', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    for (const email of ['a@example.test', 'nobody@example.test']) {
      await page.goto('/reset-password')
      await page.getByLabel('Email').fill(email)
      await page.getByRole('button', { name: 'Send reset link' }).click()
      await expect(page.getByText(/If an account exists for/)).toBeVisible()
    }
  })
})

test.describe('sessions', () => {
  test('sign in lands on the Dashboard, and a refresh keeps the session and the current route', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await expect(page).toHaveURL(/localhost:4173\/$/)
    await page.goto('/tasks/all')
    await page.reload()
    await expect(page).toHaveURL(/\/tasks\/all$/)
    await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible()
  })
  test('signing in again always lands on the Dashboard, not on the last page', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await page.goto('/calendar')
    await signOut(page)
    await login(page, 'a@example.test')
    await expect(page).toHaveURL(/localhost:4173\/$/)
  })
  test('a fresh browser session (new context) is signed out', async ({ browser, page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    const fresh = await browser.newContext()
    await sb.install(fresh)
    const p2 = await fresh.newPage()
    await p2.goto('http://localhost:4173/')
    await expect(p2.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible() // signed out: the public landing page, no app data
    await fresh.close()
  })
  test('a new tab in the same browser starts signed out (tab-scoped sessions)', async ({ context, page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    const tab = await context.newPage()
    await tab.goto('/')
    await expect(tab.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible()
    await tab.goto('/notes')
    await expect(tab).toHaveURL(/\/login$/)
  })
  test('sign out ends the session; the back button cannot reopen the app', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await page.goto('/notes') // gives the history a signed-in entry to go back to
    await signOut(page)
    await page.goBack()
    await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i })).toHaveCount(0) // landing or Login, never the app
    await page.goto('/notes')
    await expect(page).toHaveURL(/\/login$/)
  })
  test('an expired or revoked session sends the user back to sign in', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    sb.failAuthUser = true
    // Revoke first: a background sync run may refresh the token the moment it looks expired, and that refresh must fail.
    sb.users.delete('a@example.test') // refresh with the old refresh token now fails too
    await page.evaluate(() => { for (const k of Object.keys(sessionStorage)) if (/^sb-.*auth-token/.test(k)) { const v = JSON.parse(sessionStorage.getItem(k)!); v.expires_at = 1; v.expires_in = 0; sessionStorage.setItem(k, JSON.stringify(v)) } })
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible() // signed out: the public landing page, no app data
    await page.goto('/notes')
    await expect(page).toHaveURL(/\/login$/)
  })
})

test.describe('account switching', () => {
  test('account B never sees account A\'s data in the same browser, and A\'s data is intact afterwards', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    sb.addUser('b@example.test')
    await login(page, 'a@example.test')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Alice private task')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect.poll(() => sb.count('tasks')).toBe(1)
    await signOut(page)

    await login(page, 'b@example.test')
    await page.goto('/tasks/all')
    await expect(page.getByText('Alice private task')).toHaveCount(0)
    for (const s of DEMO_STRINGS) await expect(page.getByText(s)).toHaveCount(0)
    await signOut(page)

    await login(page, 'a@example.test')
    await page.goto('/tasks/all')
    await expect(page.getByText('Alice private task').first()).toBeVisible()
  })
})
