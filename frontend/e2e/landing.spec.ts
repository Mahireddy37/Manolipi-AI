import { expect, login, test } from './helpers'

const h1 = /Think clearly/

test.describe('landing page', () => {
  test('signed out, / shows the landing page with the required sections and no app data', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/localhost:4173\/$/)
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible()
    for (const name of ['Everything you need. One intelligent workspace.', 'Your workspace. Now with intelligence.', 'Why Manolipi?', 'Frequently asked questions', 'A clearer mind starts with Manolipi.']) {
      await expect(page.getByRole('heading', { name })).toBeAttached()
    }
    await expect(page.getByText('Product preview')).toBeVisible()
    await expect(page.getByText('Example conversation').first()).toBeAttached()
  })

  test('Sign In and Get Started go to the existing login and registration pages', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await page.goto('/')
    await page.getByRole('link', { name: 'Get Started Free' }).first().click()
    await expect(page).toHaveURL(/\/register$/)
    await page.goto('/')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Get Started' }).click()
    await expect(page).toHaveURL(/\/register$/)
  })

  test('signed in, / is the dashboard (never the landing page) and survives a refresh', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await expect(page).toHaveURL(/localhost:4173\/$/)
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i }).first()).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: h1 })).toHaveCount(0)
  })

  test('theme toggle, FAQ accordion and the mobile menu work', async ({ page }) => {
    await page.goto('/')
    const html = page.locator('html')
    const before = await html.getAttribute('data-theme')
    await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).click()
    await expect(html).not.toHaveAttribute('data-theme', before ?? 'x')

    const q = page.getByRole('button', { name: 'Is Manolipi free to use?' })
    await expect(q).toHaveAttribute('aria-expanded', 'false')
    await q.click()
    await expect(q).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('does not list any pricing')).toBeVisible()

    await page.setViewportSize({ width: 390, height: 800 })
    const menu = page.getByRole('button', { name: 'Open menu' })
    await menu.click()
    await expect(page.locator('#lp-mobile-menu').getByRole('link', { name: 'Features' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#lp-mobile-menu')).toBeHidden()
  })

  test('static text shows no text caret or I-beam; links, buttons and fields keep theirs', async ({ page, sb }) => {
    const styles = (selector: string) => page.locator(selector).evaluateAll((els) =>
      [...new Set(els.map((e) => { const s = getComputedStyle(e); return `${s.cursor} ${s.caretColor === 'rgba(0, 0, 0, 0)' ? 'hidden' : 'visible'}` }))])
    await page.goto('/')
    expect(await styles('.lp-home :is(h1, h2, h3, p, li, span, div):not(a *, button *)')).toEqual(['default hidden'])
    expect(await styles('.lp-home :is(a, button)')).toEqual(['pointer hidden'])
    expect(await styles('.lp-home input')).toEqual(['text visible'])

    // The signed-in app is untouched.
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    expect(await styles('main :is(h1, h2, p)')).toEqual(['auto visible'])
  })
})

test.describe('landing page accessibility', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`has no axe violations in ${scheme} mode`, async ({ page }) => {
      const { default: AxeBuilder } = await import('@axe-core/playwright')
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.addInitScript((s) => localStorage.setItem('mindflow.landing.theme', s), scheme)
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 1, name: h1 })).toBeVisible()
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
      expect(res.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
    })
  }
})
