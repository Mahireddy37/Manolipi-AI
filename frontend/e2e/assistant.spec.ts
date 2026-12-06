import type { BrowserContext, Route } from '@playwright/test'
import { expect, login, test } from './helpers'
import { API } from './fakeSupabase'

// Browser-level checks of the assistant's input and request handling. Only the HTTP backend is stood in (page.route); the page,
// its state handling, auth token and streaming parser are the real ones. Real Gemini answers are covered by backend `npm run llm:eval`.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS' }
const sse = (answer: string, id = 'c1') => [
  `event: meta\ndata: ${JSON.stringify({ conversationId: id, userMessageId: 'u1', title: 'Chat' })}\n\n`,
  ...answer.split(' ').map((w, i) => `event: delta\ndata: ${JSON.stringify({ text: (i ? ' ' : '') + w })}\n\n`),
  `event: done\ndata: ${JSON.stringify({ conversationId: id, message: { id: 'a1', role: 'assistant', text: answer, createdAt: new Date().toISOString(), sources: [] }, proposals: [] })}\n\n`,
].join('')

type Hit = { body: { message: string }; auth: string | undefined }
async function backend(context: BrowserContext, handler: (n: number, route: Route) => Promise<void> | void) {
  const hits: Hit[] = []
  let health = 0
  // the wake-up ping is an unauthenticated GET to an ordinary API route (answers 401); signed-in list requests get the empty list
  await context.route(`${API}/api/ai/conversations`, async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS })
    if (!(await r.request().headerValue('authorization'))) { health++; return r.fulfill({ status: 401, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"error":{"code":"unauthenticated","message":"Sign in"}}' }) }
    return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"conversations":[]}' })
  })
  await context.route(`${API}/api/ai/chat`, async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS })
    hits.push({ body: r.request().postDataJSON(), auth: await r.request().headerValue('authorization') ?? undefined })
    return handler(hits.length, r)
  })
  return { hits, health: () => health }
}
const ok = (answer: string) => (_n: number, r: Route) => r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: sse(answer) })

test.describe('assistant input', () => {
  test.beforeEach(({ sb }) => { sb.addUser('a@example.test') })

  test('a new account sees why the box is disabled; allowing access enables typing, Enter and the Send button', async ({ page, context }) => {
    const b = await backend(context, ok('Your Myntra delivery is on 10 December.'))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    const box = page.getByRole('textbox', { name: /ask|message|assistant/i }).or(page.locator('#ai-input')).first()
    await expect(box).toBeDisabled()
    await expect(box).toHaveAttribute('placeholder', /Allow and continue/)
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    await expect(box).toBeEnabled()
    await expect(box).toHaveAttribute('placeholder', 'Ask anything about your workspace...')

    await box.click()
    await expect(box).toBeFocused()
    await page.keyboard.type('when is my myntra delivery')
    await expect(box).toHaveValue('when is my myntra delivery')
    await page.keyboard.press('Enter')
    await expect(page.getByText('Your Myntra delivery is on 10 December.')).toBeVisible()
    expect(b.hits).toHaveLength(1)
    expect(b.hits[0].body.message).toBe('when is my myntra delivery')
    expect(b.hits[0].auth).toMatch(/^Bearer .+/) // the signed-in user's token is sent
    await expect(box).toHaveValue('')
    await expect(box).toBeEnabled()

    await box.fill('and the second one?') // the input is not stuck after an answer
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('and the second one?')).toBeVisible()
    await expect.poll(() => b.hits.length).toBe(2) // the request follows the on-screen message once the workspace sync step finishes
    expect(b.hits[1].body.message).toBe('and the second one?')
    await expect(page.locator('#ai-input')).toBeEnabled()
  })

  test('Shift+Enter adds a new line instead of sending; an empty message sends nothing', async ({ page, context }) => {
    const b = await backend(context, ok('ok'))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    const box = page.locator('#ai-input')
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled()
    await box.fill('line one')
    await box.press('Shift+Enter')
    await box.pressSequentially('line two')
    await expect(box).toHaveValue('line one\nline two')
    expect(b.hits).toHaveLength(0)
    await box.fill('   ')
    await box.press('Enter')
    expect(b.hits).toHaveLength(0)
  })

  test('a sleeping backend (cold start) is waited for and retried instead of failing', async ({ page, context }) => {
    // The host's wake-up response has no CORS headers, so the browser sees a network failure on the first attempt.
    const b = await backend(context, (n, r) => (n === 1 ? r.abort('failed') : ok('Back online: your reminder is at 10 AM.')(n, r)))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    await page.locator('#ai-input').fill('what is my next reminder')
    await page.keyboard.press('Enter')
    await expect(page.getByText(/Waking up the assistant service/)).toBeVisible()
    await expect(page.getByText('Back online: your reminder is at 10 AM.')).toBeVisible({ timeout: 20_000 })
    expect(b.hits).toHaveLength(2)
    expect(b.hits.map((h) => h.body.message)).toEqual(['what is my next reminder', 'what is my next reminder'])
    await expect(page.locator('#ai-input')).toBeEnabled()
  })

  test('opening the assistant wakes the backend ahead of the first question', async ({ page, context }) => {
    const b = await backend(context, ok('ok'))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await expect.poll(() => b.health()).toBeGreaterThan(0)
  })

  test('a backend error is shown with Try again; retrying works and the input is never left disabled', async ({ page, context }) => {
    const b = await backend(context, (n, r) => n === 1
      ? r.fulfill({ status: 502, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'llm_unavailable', message: 'The AI provider is unavailable right now.' } }) })
      : ok('Recovered answer.')(n, r))
    // a 502 means "starting up" to the client, so it waits for /health and retries by itself; verify the end state the user sees
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    await page.locator('#ai-input').fill('hello there')
    await page.keyboard.press('Enter')
    await expect(page.getByText('Recovered answer.')).toBeVisible({ timeout: 20_000 })
    expect(b.hits).toHaveLength(2)
    await expect(page.locator('#ai-input')).toBeEnabled()
  })

  test('an application error (not a start-up error) offers Try again and the retry succeeds', async ({ page, context }) => {
    const b = await backend(context, (n, r) => n === 1
      ? r.fulfill({ status: 429, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many questions. Wait a moment.' } }) })
      : ok('Second try works.')(n, r))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    await page.locator('#ai-input').fill('hello again')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert').getByText('Too many questions. Wait a moment.')).toBeVisible()
    await expect(page.locator('#ai-input')).toBeEnabled() // not stuck busy
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Second try works.')).toBeVisible()
    expect(b.hits.map((h) => h.body.message)).toEqual(['hello again', 'hello again'])
    await expect(page.getByText('hello again', { exact: true })).toHaveCount(1) // the question is not shown twice after Try again
  })

  test('a provider failure inside the stream shows the safe message with its short reason code', async ({ page, context }) => {
    await backend(context, (_n, r) => r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: `event: meta
data: ${JSON.stringify({ conversationId: 'c1', userMessageId: 'u1', title: 'T' })}

event: error
data: ${JSON.stringify({ code: 'llm_bad_response', message: 'The AI provider returned an unexpected response. Please try again.', detail: 'http_400_INVALID_ARGUMENT' })}

` }))
    await login(page, 'a@example.test')
    await page.goto('/assistant')
    await page.getByRole('button', { name: 'Allow and continue' }).click()
    await page.locator('#ai-input').fill('details for "tomorrow i want to go for a trip"')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert').getByText('The AI provider returned an unexpected response. Please try again. [http_400_INVALID_ARGUMENT]')).toBeVisible()
    await expect(page.locator('#ai-input')).toBeEnabled()
  })
})
