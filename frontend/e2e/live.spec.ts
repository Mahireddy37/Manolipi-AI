// OPT-IN end-to-end checks against a REAL Supabase project with two dedicated, email-confirmed TEST accounts.
// Skipped unless E2E_LIVE=1. Run:  E2E_LIVE=1 E2E_USER_A=a@... E2E_PASS_A=... E2E_USER_B=b@... E2E_PASS_B=... npm run e2e:live
// Use a separate (staging) Supabase project, or accounts you delete afterwards. These tests only create records titled "e2e-..."
// in the TEST accounts and remove them again; they never touch other users.
import { test, expect, type Page } from '@playwright/test'

const live = process.env.E2E_LIVE === '1'
const A = { email: process.env.E2E_USER_A ?? '', pass: process.env.E2E_PASS_A ?? '' }
const B = { email: process.env.E2E_USER_B ?? '', pass: process.env.E2E_PASS_B ?? '' }
test.skip(!live || !A.email || !B.email, 'set E2E_LIVE=1 and the four E2E_* variables to run against a real Supabase project')

async function signIn(page: Page, u: { email: string; pass: string }) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(u.email)
  await page.getByLabel('Password', { exact: true }).fill(u.pass)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/localhost:4173\/$/, { timeout: 20_000 })
}
const token = (page: Page) => page.evaluate(() => { const k = Object.keys(sessionStorage).find((x) => /^sb-.*auth-token$/.test(x)); return k ? (JSON.parse(sessionStorage.getItem(k)!).access_token as string) : '' })

test('two real accounts are isolated end to end', async ({ browser }) => {
  const title = `e2e-private-${Date.now()}`
  const ctxA = await browser.newContext(); const pa = await ctxA.newPage()
  const ctxB = await browser.newContext(); const pb = await ctxB.newPage()
  await signIn(pa, A)
  await pa.getByRole('textbox', { name: 'Quick capture' }).fill(title)
  await pa.getByRole('button', { name: 'Add task' }).click()
  await pa.waitForTimeout(4000) // let the sync write it
  await pa.reload()
  await pa.goto('/tasks/all')
  await expect(pa.getByText(title).first()).toBeVisible()

  await signIn(pb, B)
  await pb.goto('/tasks/all')
  await expect(pb.getByText(title)).toHaveCount(0)

  // Direct API attempt: B's token asks PostgREST for A's task by title. RLS must return nothing.
  const url = process.env.VITE_SUPABASE_URL ?? ''
  const anon = process.env.VITE_SUPABASE_ANON_KEY ?? ''
  const res = await pb.request.get(`${url}/rest/v1/tasks?title=eq.${encodeURIComponent(title)}&select=id`, { headers: { apikey: anon, Authorization: `Bearer ${await token(pb)}` } })
  expect(res.status()).toBe(200)
  expect(await res.json()).toEqual([])
  const anonRes = await pb.request.get(`${url}/rest/v1/tasks?select=id`, { headers: { apikey: anon, Authorization: `Bearer ${anon}` } })
  expect([401, 403, 200]).toContain(anonRes.status())
  if (anonRes.status() === 200) expect(await anonRes.json()).toEqual([])

  // clean up the test record from A
  await pa.goto('/tasks/all')
  await pa.getByText(title).first().click()
  await pa.getByRole('button', { name: 'Delete', exact: true }).click()
  await pa.getByRole('button', { name: 'Delete task', exact: true }).click()
  await pa.waitForTimeout(4000)
  await ctxA.close(); await ctxB.close()
})
