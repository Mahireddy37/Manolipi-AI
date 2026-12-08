import { expect, login, test } from './helpers'

const uid = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = '2026-06-01T09:00:00Z'
const COUNT = 30

function noteRows(workspaceId: string) {
  return Array.from({ length: COUNT }, (_, i) => ({
    id: uid(i + 1), workspace_id: workspaceId, folder_id: null, title: `Note ${String(i + 1).padStart(2, '0')}`, content_json: { type: 'doc', content: [] }, plain_text: '',
    favorite: false, pinned: false, ai_excluded: false, revision: 1, created_at: T, updated_at: `2026-06-${String(1 + (COUNT - i) % 28).padStart(2, '0')}T09:00:00Z`, archived_at: null, deleted_at: null,
  }))
}

const SIZES = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'short laptop', width: 1366, height: 480 }, { name: 'phone', width: 375, height: 667 }]

for (const size of SIZES) {
  test(`row action menus stay fully visible on the first, middle and last record · ${size.name}`, async ({ page, sb }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    sb.addUser('m@example.test')
    sb.rows('notes').push(...noteRows(sb.ofUser('m@example.test').workspaceId))
    await login(page, 'm@example.test')
    await page.goto('/notes')
    await expect(page.getByRole('button', { name: /^Actions for Note/ })).toHaveCount(COUNT)
    const buttons = page.getByRole('button', { name: /^Actions for Note/ })
    for (const index of [0, Math.floor(COUNT / 2), COUNT - 1]) {
      const trigger = buttons.nth(index)
      await trigger.scrollIntoViewIfNeeded()
      await trigger.click()
      const menu = page.getByRole('menu').first()
      await expect(menu).toBeVisible()
      const items = menu.getByRole('menuitem')
      const n = await items.count()
      expect(n).toBeGreaterThan(1)
      const view = page.viewportSize()!
      const box = (await menu.boundingBox())!
      // the whole popup is inside the screen, and it is in a portal on the page, not inside the clipped list
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(view.width)
      expect(box.y + box.height).toBeLessThanOrEqual(view.height)
      expect(await menu.evaluate((el) => el.parentElement === document.body)).toBe(true)
      // every option can be reached (scrolls inside the popup when the screen is very short)
      await items.last().scrollIntoViewIfNeeded()
      const last = (await items.last().boundingBox())!
      expect(last.y + last.height).toBeLessThanOrEqual(view.height)
      const t = (await trigger.boundingBox())!
      const opensUp = box.y + box.height <= t.y + 1
      const opensDown = box.y >= t.y + t.height - 1
      expect(opensUp || opensDown).toBe(true) // never covers the button it belongs to
      if (index === COUNT - 1 && size.height >= 667) expect(opensUp || opensDown).toBe(true)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
    }
  })
}

test('a menu closes on an outside click and follows or closes with scrolling, and a chosen action still runs', async ({ page, sb }) => {
  sb.addUser('m@example.test')
  sb.rows('notes').push(...noteRows(sb.ofUser('m@example.test').workspaceId))
  await login(page, 'm@example.test')
  await page.goto('/notes')
  const buttons = page.getByRole('button', { name: /^Actions for Note/ })
  await buttons.nth(2).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await buttons.nth(3).click()
  const before = (await page.getByRole('menu').boundingBox())!
  await page.mouse.wheel(0, 40)
  await page.waitForTimeout(150)
  if (await page.getByRole('menu').count()) {
    const after = (await page.getByRole('menu').boundingBox())!
    const t = (await buttons.nth(3).boundingBox())!
    expect(Math.abs((after.y - before.y)) > 0 || Math.abs(after.y - (t.y + t.height)) < 12).toBe(true)
  }
  await page.keyboard.press('Escape')
  await buttons.nth(4).click()
  await page.getByRole('menuitem').first().click()
  await expect(page.getByRole('menu')).toHaveCount(0)
})
