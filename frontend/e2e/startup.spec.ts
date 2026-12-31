import type { Page } from '@playwright/test'
import { expect, expireToken, login, signOut, test } from './helpers'
import { API } from './fakeSupabase'

// Opening the app while signed in: the shell and the cached workspace are there at once, whatever the network does.
const nav = (p: Page) => p.getByRole('navigation', { name: 'Main' })
const EMAIL = 'a@example.test'
const stamp = '2026-01-01T00:00:00Z'
const taskRow = (ws: string, n: number, title: string) => ({ id: `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`, workspace_id: ws, title, description: '', status: 'backlog', priority: 'medium', due_date: null, due_time: null, timezone: 'Asia/Kolkata', note_id: null, source_block_id: null, source_text: null, created_at: stamp, completed_at: null })
const synced = (p: Page) => expect.poll(() => p.evaluate(() => { const k = Object.keys(localStorage); return k.some((x) => x.endsWith(':synced')) && !k.some((x) => x.endsWith(':pending')) })).toBe(true)

/** Notes every frame without the shell or with a full-screen loader once the page body exists. */
const watch = (p: Page) => p.addInitScript(() => {
  const w = window as unknown as { bad: string[]; cls: number }
  w.bad = []; w.cls = 0
  new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number })[]) w.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
  const look = () => {
    if (performance.getEntriesByName('first-contentful-paint').length) {
      const shell = [...document.querySelectorAll('aside nav a')].some((e) => e.getClientRects().length)
      if (!shell) w.bad.push(document.body.innerText.slice(0, 80) || 'blank')
    }
    requestAnimationFrame(look)
  }
  look()
})
const bad = (p: Page) => p.evaluate(() => (window as unknown as { bad: string[] }).bad)

test.describe('instant opening', () => {
  test.beforeEach(async ({ sb, page }) => {
    const { workspaceId } = sb.addUser(EMAIL)
    sb.rows('tasks').push(taskRow(workspaceId, 1, 'Cached task'))
    await login(page, EMAIL)
    await synced(page)
    await page.goto('/privacy-policy') // same storage, app not running
  })

  for (const [name, path] of [['the dashboard', '/'], ['a deep link', '/tasks/all']] as const) {
    test(`an expired token and a slow network do not hold back ${name}`, async ({ page, sb, context }) => {
      await context.route(`${API}/**`, () => { /* backend asleep: never answers */ })
      await expireToken(page)
      sb.delay = { auth: 6000, rest: 1000 }
      await watch(page)
      const start = Date.now()
      await page.goto(path)
      await expect(nav(page)).toBeVisible()
      if (path === '/') await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)/i })).toBeVisible()
      else await expect(page.getByText('Cached task').first()).toBeVisible()
      expect(Date.now() - start).toBeLessThan(3000) // far below the 6 s the token refresh takes
      expect(await bad(page)).toEqual([])
      await expect(page).toHaveURL(new RegExp(`${path}$`))
    })
  }

  test('a refresh and a new tab keep the page, with no loader, blank frame or shift', async ({ page, context }) => {
    await page.goto('/tasks/all')
    await expect(page.getByText('Cached task').first()).toBeVisible()
    await watch(page)
    await page.reload()
    await expect(page.getByText('Cached task').first()).toBeVisible()
    await page.waitForTimeout(2500) // the background sync has finished
    expect(await bad(page)).toEqual([])
    expect(await page.evaluate(() => (window as unknown as { cls: number }).cls)).toBeLessThan(0.02)
    const tab = await context.newPage()
    await watch(tab)
    await tab.goto('/tasks/all')
    await expect(tab.getByText('Cached task').first()).toBeVisible()
    expect(await bad(tab)).toEqual([])
  })

  test('opening makes one session check, one read per table and no writes', async ({ page, sb }) => {
    sb.log.length = 0; sb.authLog.length = 0
    await page.goto('/')
    await expect(nav(page)).toBeVisible()
    await page.waitForTimeout(4000)
    expect(sb.authLog).toEqual(['GET /auth/v1/user'])
    expect(sb.log.filter((l) => l.method !== 'GET')).toEqual([])
    const perTable = new Map<string, number>()
    for (const l of sb.log) perTable.set(l.table, (perTable.get(l.table) ?? 0) + 1)
    expect([...perTable].filter(([, n]) => n > 1)).toEqual([])
  })

  test('data changed on another device replaces the cached copy, and deleted items do not come back', async ({ page, sb }) => {
    const { workspaceId } = sb.ofUser(EMAIL)
    sb.tables.set('tasks', [taskRow(workspaceId, 2, 'Made on the phone')])
    sb.delay.rest = 300
    await page.goto('/tasks/all')
    await expect(page.getByText('Cached task').first()).toBeVisible()
    await expect(page.getByText('Made on the phone').first()).toBeVisible()
    await expect(page.getByText('Cached task')).toHaveCount(0)
    await page.waitForTimeout(2500)
    expect(sb.rows('tasks').map((t) => t.title)).toEqual(['Made on the phone'])
  })

  test('an edit made before the background sync finished is kept and uploaded', async ({ page, sb }) => {
    await expireToken(page)
    sb.delay = { auth: 2000, rest: 500 }
    await page.goto('/tasks/all')
    await page.getByRole('checkbox').first().click()
    await expect.poll(() => sb.rows('tasks')[0].status, { timeout: 15_000 }).toBe('completed')
    await page.waitForTimeout(1000)
    expect(sb.rows('tasks')).toHaveLength(1)
  })

  test('a session revoked on the server is found although the token has not run out, and the cached copy is removed', async ({ page, sb }) => {
    sb.failAuthUser = true
    sb.users.delete(EMAIL) // the refresh is refused too
    await page.goto('/tasks/all')
    await expect(page).toHaveURL(/\/login$/)
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /^sb-|^mindflow\.(session|boot|workspace\.(active|v1:))/.test(k)))).toEqual([])
  })

  test('signing out right after opening, before the sync finished, still clears the cached copy', async ({ page, sb }) => {
    sb.delay.rest = 5000
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)/i })).toBeVisible()
    await signOut(page)
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /^mindflow\.(session|boot|workspace\.(active|v1:))/.test(k)))).toEqual([])
  })

  test("another account's cached copy is never shown, even if the stored pointer is wrong", async ({ page, sb }) => {
    sb.delay = { auth: 1500, rest: 1500 }
    await page.evaluate(() => {
      const mine = localStorage.getItem('mindflow.workspace.active.v1')!
      localStorage.setItem('mindflow.workspace.v1:other', localStorage.getItem(`mindflow.workspace.v1:${mine}`)!.replaceAll('Cached task', 'Secret of somebody else'))
      localStorage.setItem('mindflow.workspace.active.v1', 'other')
    })
    await page.goto('/tasks/all')
    await expect(page.getByText('Cached task').first()).toBeVisible()
    await expect(page.getByText('Secret of somebody else')).toHaveCount(0)
  })

  test('the saved theme and collapsed sidebar are right on the first frame', async ({ page }) => {
    await page.goto('/settings')
    await page.evaluate(() => { localStorage.setItem('mindflow.sidebar.collapsed', '1'); localStorage.setItem('mindflow.boot.prefs.v1', JSON.stringify({ theme: 'dark' })) })
    await page.route('**/assets/*.js', () => { /* no bundle ever arrives: only the static shell is there */ })
    await page.goto('/calendar', { waitUntil: 'commit' })
    const shell = page.locator('#mf-shell')
    await expect(shell.locator('aside')).toBeVisible()
    expect((await shell.locator('aside').boundingBox())!.width).toBe(64)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(shell.locator('nav a.bg-selected')).toHaveAttribute('href', '/calendar')
  })
})

test('first sign-in with a slow database shows skeletons in the sections, not a loading page or "nothing here"', async ({ page, sb }) => {
  const { workspaceId } = sb.addUser(EMAIL)
  sb.rows('tasks').push(taskRow(workspaceId, 1, 'From the database'))
  sb.delay.rest = 1500
  await login(page, EMAIL)
  await page.getByRole('link', { name: 'Notes', exact: true }).click()
  await expect(page.locator('main .skeleton').first()).toBeVisible()
  await expect(page.getByText('Create your first note.')).toHaveCount(0)
  await expect(nav(page)).toBeVisible()
  await expect(page.getByText('Create your first note.')).toBeVisible()
  await expect(page.locator('main .skeleton')).toHaveCount(0)
})
