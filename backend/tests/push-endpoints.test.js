// /api/push/tick and /api/notifications/test with test doubles (no database, no push service).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { HttpError } from '../src/auth.js'
import { loadConfig } from '../src/config.js'
import { makeApp } from '../src/server.js'

const SECRET = 's'.repeat(32)
async function start(push, { rpc = async () => 'n-1' } = {}) {
  const cfg = loadConfig({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon-key-123456', LLM_API_KEY: 'k'.repeat(20), APP_ENV: 'test' })
  const app = makeApp(cfg, {
    push,
    authenticate: async (req) => { if (req.headers.authorization !== 'Bearer good') throw new HttpError(401, 'unauthenticated', 'no'); return { token: 'good', user: { id: 'u1' } } },
    dbFactory: () => ({ req: (method, path) => { assert.equal(method, 'POST'); assert.equal(path, 'rpc/create_test_notification'); return rpc() } }),
  })
  const server = createServer(app.handler)
  await new Promise((r) => server.listen(0, r))
  const base = `http://127.0.0.1:${server.address().port}`
  return { base, stop: () => { app.close(); server.close() } }
}
const post = (url, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })

test('tick: 503 when push is not configured, 401 without the right secret, runs once with it', async () => {
  let s = await start(null)
  assert.equal((await post(`${s.base}/api/push/tick`, { 'x-worker-secret': SECRET })).status, 503)
  s.stop()
  let ticks = 0
  s = await start({ workerSecret: SECRET, tick: async () => { ticks++; return { sent: 1 } }, deliver: async () => null })
  assert.equal((await post(`${s.base}/api/push/tick`)).status, 401)
  assert.equal((await post(`${s.base}/api/push/tick`, { 'x-worker-secret': SECRET.slice(1) + 'x' })).status, 401)
  const ok = await post(`${s.base}/api/push/tick`, { 'x-worker-secret': SECRET })
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { ok: true, stats: { sent: 1 } })
  assert.equal(ticks, 1)
  s.stop()
})

test('test notification: requires sign-in, delivers at once when push is configured, else queued', async () => {
  const delivered = []
  let s = await start({ workerSecret: SECRET, tick: async () => ({}), deliver: async (id) => { delivered.push(id); return { state: 'accepted', expired: 0 } } })
  assert.equal((await post(`${s.base}/api/notifications/test`)).status, 401)
  const r = await post(`${s.base}/api/notifications/test`, { authorization: 'Bearer good' })
  assert.deepEqual(await r.json(), { id: 'n-1', push: 'accepted' })
  assert.deepEqual(delivered, ['n-1'])
  s.stop()
  s = await start(null)
  assert.deepEqual(await (await post(`${s.base}/api/notifications/test`, { authorization: 'Bearer good' })).json(), { id: 'n-1', push: 'queued' })
  s.stop()
  s = await start(null, { rpc: async () => { throw new HttpError(429, 'rate_limited', 'Please wait a few seconds before sending another test.') } })
  assert.equal((await post(`${s.base}/api/notifications/test`, { authorization: 'Bearer good' })).status, 429)
  s.stop()
})
