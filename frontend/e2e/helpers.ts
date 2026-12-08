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

/** Sign out lands on the public landing page at "/". */
export async function signOut(page: Page) {
  await page.getByTitle('Sign out').click()
  await expect(page).toHaveURL(/localhost:4173\/$/)
  await expect(page.getByRole('heading', { level: 1, name: /Think clearly/ })).toBeVisible()
}

/** Creates a task through Quick Capture on the Dashboard (real UI path). */
export async function addTaskViaCapture(page: Page, title: string) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Quick capture' }).fill(title)
  await page.getByRole('button', { name: 'Add task' }).click()
}

export const DEMO_STRINGS = ['Welcome to MindFlow AI', 'API sprint meeting', 'Python study plan', 'Demo User', 'demo@mindflow.local', 'Send weekly status update', 'Plan the week']
