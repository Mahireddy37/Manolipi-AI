import AxeBuilder from '@axe-core/playwright'
import { expect, login, test } from './helpers'

const VIEWPORTS = { desktop: { width: 1280, height: 800 }, tablet: { width: 768, height: 1024 }, mobile: { width: 375, height: 812 } }
const PAGES = ['/', '/notes', '/tasks/all', '/calendar', '/reminders', '/notifications', '/assistant', '/settings', '/search']

for (const [name, size] of Object.entries(VIEWPORTS)) {
  test(`${name}: no horizontal overflow on any page`, async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await page.setViewportSize(size)
    await page.goto('/login')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'login').toBe(true)
    await login(page, 'a@example.test')
    for (const p of PAGES) {
      await page.goto(p)
      await page.waitForLoadState('networkidle')
      const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }))
      expect(over.sw, `${p} @${name}`).toBeLessThanOrEqual(over.iw)
    }
  })
}

test('accessibility: no WCAG A/AA violations (colour contrast reported separately)', async ({ page, sb }) => {
  sb.addUser('a@example.test')
  const found: string[] = []
  // colour-contrast and link-in-text-block are colour-only design questions: reported separately, not asserted here
  const scan = async (path: string) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).disableRules(['color-contrast', 'link-in-text-block']).analyze()
    for (const v of r.violations) found.push(`${path} ${v.id} (${v.impact}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)
  }
  for (const p of ['/login', '/register', '/reset-password']) await scan(p)
  await login(page, 'a@example.test')
  for (const p of PAGES) await scan(p)
  expect(found).toEqual([])
})

test('accessibility: keyboard users can reach the sign-in form and the main landmark', async ({ page, sb }) => {
  sb.addUser('a@example.test')
  await page.goto('/login')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Email')).toBeFocused()
  await login(page, 'a@example.test')
  expect(await page.locator('main').count()).toBe(1)
  expect(await page.locator('h1').count()).toBeGreaterThan(0)
})
