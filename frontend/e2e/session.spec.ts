import { chromium, type Page } from '@playwright/test'
import { expect, expireToken, login, signOut, test } from './helpers'
import { FakeSupabase } from './fakeSupabase'

// A sign-in lasts until Sign out (or until the session is revoked) and is shared by every tab of the browser.
const dashboard = (p: Page) => p.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i }).first()
const landing = (p: Page) => p.getByRole('heading', { level: 1, name: /Think clearly/ })
const authKeys = (p: Page) => p.evaluate(() => Object.keys(localStorage).filter((k) => /^sb-|^mindflow\.(session|workspace\.active)/.test(k)))
const workspaceCopies = (p: Page) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('mindflow.workspace.v1:0')))

/** Waits until the workspace was loaded into this browser and nothing is left to upload. */
const synced = (p: Page) => expect.poll(() => p.evaluate(() => { const k = Object.keys(localStorage); return k.some((x) => x.endsWith(':synced')) && !k.some((x) => x.endsWith(':pending')) })).toBe(true)

/** Records, on every frame from the first, whether the landing page, Login or the signed-in app was on screen. */
const watchScreens = (p: Page) => p.addInitScript(() => {
  const seen = new Set<string>(); (window as unknown as { seen: Set<string> }).seen = seen
  const look = () => {
    const visible = (s: string) => !!document.querySelector<HTMLElement>(s)?.getClientRects().length
    if (visible('.lp-root')) seen.add('landing')
    if (visible('input[type=password]')) seen.add('login')
    if (visible('[aria-label="Sign out"]')) seen.add('app')
    requestAnimationFrame(look)
  }
  look()
})
const seen = (p: Page) => p.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])

test.describe('persistent sign-in', () => {
  test.beforeEach(({ sb }) => { sb.addUser('a@example.test') })

  test('closing the tab and opening the site again goes straight to the dashboard, with no flash of the landing or login page', async ({ context, page }) => {
    await login(page, 'a@example.test')
    await page.close()
    const again = await context.newPage()
    await watchScreens(again)
    await again.goto('/')
    await expect(dashboard(again)).toBeVisible()
    await expect(again).toHaveURL(/localhost:4173\/$/)
    expect(await seen(again)).toEqual(['app'])
    await again.goto('/login') // the sign-in page is not shown to someone already signed in
    await expect(again).toHaveURL(/localhost:4173\/$/)
  })

  test('deep links open directly in a new tab', async ({ context, page, sb }) => {
    await login(page, 'a@example.test')
    const id = '30000000-0000-4000-8000-000000000001'
    sb.rows('notes').push({ id, workspace_id: sb.ofUser('a@example.test').workspaceId, folder_id: null, title: 'Deep linked note', content_json: { type: 'doc', content: [{ type: 'paragraph' }] }, plain_text: '', favorite: false, pinned: false, ai_excluded: false, revision: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', archived_at: null, deleted_at: null })
    const tab = await context.newPage()
    for (const path of ['/tasks/all', '/calendar', `/notes/${id}`]) {
      await tab.goto(path)
      await expect(tab.getByRole('button', { name: 'Sign out' })).toBeVisible()
      await expect(tab).toHaveURL(new RegExp(`${path}$`))
    }
    await expect(tab.locator('input[value="Deep linked note"], textarea:text("Deep linked note"), h1:has-text("Deep linked note")').first()).toBeVisible()
  })

  test('closing and reopening the whole browser keeps the user signed in', async ({ channel }, info) => {
    const sb = new FakeSupabase()
    sb.addUser('a@example.test')
    const open = async () => {
      const ctx = await chromium.launchPersistentContext(info.outputPath('profile'), { channel, baseURL: 'http://localhost:4173' })
      await sb.install(ctx)
      return ctx
    }
    let ctx = await open()
    await login(ctx.pages()[0], 'a@example.test')
    await ctx.close()
    ctx = await open()
    const page = ctx.pages()[0]
    await page.goto('/')
    await expect(dashboard(page)).toBeVisible()
    await ctx.close()
  })

  test('an expired access token is renewed on opening, without signing in again', async ({ page }) => {
    await login(page, 'a@example.test')
    await expireToken(page)
    await watchScreens(page)
    await page.goto('/')
    await expect(dashboard(page)).toBeVisible()
    expect(await seen(page)).toEqual(['app'])
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k))!)!).expires_at)).toBeGreaterThan(1)
  })

  test('starting offline with an expired token does not sign the user out', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    await page.goto('about:blank')
    await page.goto('/privacy-policy') // same storage, no auth client running
    await expireToken(page)
    sb.offline = true
    await page.goto('/')
    await expect(dashboard(page)).toBeVisible({ timeout: 15_000 })
    expect((await authKeys(page)).length).toBe(3)
  })

  test('a session revoked while away ends on Login and leaves no cached workspace behind', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    await synced(page)
    await page.goto('/privacy-policy')
    await expireToken(page)
    sb.users.delete('a@example.test')
    await watchScreens(page)
    await page.goto('/tasks/all')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    expect(await seen(page)).not.toContain('landing') // the app may show its own cached copy until Supabase rejects the session
    expect(await authKeys(page)).toEqual([])
    expect(await workspaceCopies(page)).toEqual([])
  })
})

test.describe('several tabs', () => {
  test.beforeEach(({ sb }) => { sb.addUser('a@example.test') })

  test('signing in reaches a tab that shows the landing page', async ({ context, page }) => {
    const other = await context.newPage()
    await other.goto('/')
    await expect(landing(other)).toBeVisible()
    await login(page, 'a@example.test')
    await expect(dashboard(other)).toBeVisible()
  })

  test('signing out reaches every tab, sends it to Login and clears tokens, session and cached workspace', async ({ context, page, sb }) => {
    await login(page, 'a@example.test')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Synced task')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect.poll(() => sb.count('tasks')).toBe(1)
    const home = await context.newPage(); await home.goto('/'); await expect(dashboard(home)).toBeVisible()
    const notes = await context.newPage(); await notes.goto('/notes'); await expect(notes.getByRole('button', { name: 'Sign out' })).toBeVisible()
    await page.waitForTimeout(2500) // every tab has finished syncing
    await signOut(page)
    for (const p of [home, notes]) {
      await expect(p).toHaveURL(/\/login$/)
      await expect(p.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    }
    expect(await authKeys(page)).toEqual([])
    expect(await workspaceCopies(page)).toEqual([])
    await home.goto('/tasks/all')
    await expect(home).toHaveURL(/\/login$/)
    await home.goto('/')
    await expect(landing(home)).toBeVisible()

    await login(page, 'a@example.test') // and back in: the other tabs follow, the data comes from the database
    await expect(dashboard(notes)).toBeVisible()
    await page.goto('/tasks/all')
    await expect(page.getByText('Synced task').first()).toBeVisible()
  })

  test('closing the tab right after Sign out leaves nothing to sign back in with, even if the server never answers', async ({ context, page }) => {
    await login(page, 'a@example.test')
    await context.route('**/auth/v1/logout**', () => { /* never answers */ })
    await signOut(page)
    await page.close()
    const tab = await context.newPage()
    await tab.goto('/login')
    await tab.waitForTimeout(1500) // time for the auth client to restore anything it could find
    await expect(tab).toHaveURL(/\/login$/)
    expect(await authKeys(tab)).toEqual([])
  })

  test('work that has not reached the database survives Sign out and is uploaded after the next sign-in', async ({ page, sb }) => {
    await login(page, 'a@example.test')
    sb.failTables.add('tasks')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Not uploaded yet')
    await page.getByRole('button', { name: 'Add task' }).click()
    await signOut(page)
    expect(sb.count('tasks')).toBe(0)
    sb.failTables.clear()
    await login(page, 'a@example.test')
    await expect.poll(() => sb.count('tasks', (r) => r.title === 'Not uploaded yet')).toBe(1)
  })
})
