import { expect, test as base, type Page } from '@playwright/test'
import { FakeSupabase } from './fakeSupabase'

export const test = base.extend<{ sb: FakeSupabase }>({
  sb: async ({ context }, use) => {
    const sb = new FakeSupabase()
    await sb.install(context)
    await use(sb)
  },
})
export { expect }

export async function login(page: Page, email: string, password = 'Password123!') {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: /good (morning|afternoon|evening)|welcome/i }).first()).toBeVisible()
}

/** Makes the stored access token look expired, as after a long absence. */
export const expireToken = (page: Page) => page.evaluate(() => {
  const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x))!
  localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), expires_at: 1, expires_in: 0 }))
})

/** Sign out lands on the sign-in page. */
export async function signOut(page: Page) {
  await page.getByTitle('Sign out').click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
}

/** Creates a task through Quick Capture on the Dashboard (real UI path). */
export async function addTaskViaCapture(page: Page, title: string) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Quick capture' }).fill(title)
  await page.getByRole('button', { name: 'Add task' }).click()
}

export const DEMO_STRINGS = ['Welcome to MindFlow AI', 'API sprint meeting', 'Python study plan', 'Demo User', 'demo@mindflow.local', 'Send weekly status update', 'Plan the week']
