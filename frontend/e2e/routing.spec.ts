import { expect, login, test } from './helpers'

// Direct URL access and refresh on the production bundle (vite preview serves the SPA fallback the way vercel.json does).
const signedIn = ['/', '/notes', '/search', '/tasks/today', '/tasks/all', '/calendar', '/reminders', '/notifications', '/assistant', '/settings']

test.describe('routing', () => {
  test('every signed-in route opens directly and survives a refresh', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    for (const r of signedIn) {
      await page.goto(r)
      await expect(page).toHaveURL(new RegExp(`${r === '/' ? '/$' : r}$`))
      await expect(page.locator('main, [role="main"], h1').first()).toBeVisible()
      await page.reload()
      await expect(page).toHaveURL(new RegExp(`${r === '/' ? '/$' : r}$`))
      await expect(page.locator('main, [role="main"], h1').first()).toBeVisible()
      await expect(page.getByText(/NOT_FOUND|404/)).toHaveCount(0)
    }
  })

  test('public auth routes open directly and survive a refresh', async ({ page }) => {
    for (const [r, heading] of [['/login', 'Sign in'], ['/register', /create|sign up|register/i], ['/reset-password', 'Reset password']] as const) {
      await page.goto(r)
      await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible()
      await page.reload()
      await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible()
    }
  })

  test('/auth/confirm opens (no 404) and, with no valid link, ends on the Login page with a clear message', async ({ page }) => {
    const res = await page.goto('/auth/confirm')
    expect(res?.status()).toBe(200)
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByRole('alert').first()).toBeVisible()
  })

  test('/update-password opens directly and explains an invalid reset link', async ({ page }) => {
    const res = await page.goto('/update-password')
    expect(res?.status()).toBe(200)
    await expect(page.getByText('This reset link is invalid or has expired.')).toBeVisible()
  })

  test('signed out, a protected deep link goes to Login; an unknown path goes home, never to a server 404', async ({ page }) => {
    for (const r of ['/notes', '/settings']) {
      const res = await page.goto(r)
      expect(res?.status()).toBe(200)
      await expect(page).toHaveURL(/\/login$/)
    }
    const res = await page.goto('/does-not-exist')
    expect(res?.status()).toBe(200)
    await expect(page).toHaveURL(/localhost:4173\/$/) // unknown paths fall back to the public home page
    await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible()
  })

  test('static assets and the service worker are served as files, not as the HTML fallback', async ({ request }) => {
    const sw = await request.get('/sw.js')
    expect(sw.status()).toBe(200)
    expect(sw.headers()['content-type']).toMatch(/javascript/)
    expect(await sw.text()).toMatch(/addEventListener\('push'/)
    const html = await (await request.get('/')).text()
    const asset = /\/assets\/[^"']+\.js/.exec(html)![0]
    const js = await request.get(asset)
    expect(js.status()).toBe(200)
    expect(js.headers()['content-type']).toMatch(/javascript/)
  })
})
