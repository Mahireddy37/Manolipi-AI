import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { authenticate, _clearAuthCache } from '../src/auth.js'
import { addUser, boot, newStore, testConfig } from './helpers.js'

const store = newStore()
const alice = addUser(store)
let t
let base
before(async () => {
  t = await boot({ store, cfg: testConfig({ corsOrigins: ['https://app.example.com'], limits: { ipPerMinute: 1000 } }) })
  base = new URL((await t.api('GET', '/health', { raw: true })).url).origin
})
after(() => t.close())

describe('HTTP surface', () => {
  it('CORS: only allow-listed origins get CORS headers; preflight works', async () => {
    const none = await fetch(`${base}/health`)
    assert.equal(none.headers.get('access-control-allow-origin'), null)
    const evil = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } })
    assert.equal(evil.headers.get('access-control-allow-origin'), null)
    const good = await fetch(`${base}/health`, { headers: { origin: 'https://app.example.com' } })
    assert.equal(good.headers.get('access-control-allow-origin'), 'https://app.example.com')
    const pre = await fetch(`${base}/api/ai/chat`, { method: 'OPTIONS', headers: { origin: 'https://app.example.com' } })
    assert.equal(pre.status, 204)
  })
  it('sets hardening headers and never caches API responses', async () => {
    const r = await fetch(`${base}/health`)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(r.headers.get('cache-control'), 'no-store')
  })
  it('unknown paths are 404 and API routes need authentication', async () => {
    assert.equal((await t.api('GET', '/nope')).status, 404)
    assert.equal((await t.api('GET', '/api/ai/conversations')).status, 401)
    assert.equal((await t.api('GET', '/api/ai/conversations', { token: 'tok-not-a-user' })).status, 401)
  })
  it('rejects non-JSON, oversized and malformed bodies', async () => {
    const h = { authorization: `Bearer ${alice.token}` }
    const post = (headers, body) => fetch(`${base}/api/ai/conversations`, { method: 'POST', headers: { ...h, ...headers }, body })
    assert.equal((await post({ 'content-type': 'text/plain' }, 'x')).status, 415)
    assert.equal((await post({ 'content-type': 'application/json' }, '{bad')).status, 400)
    assert.equal((await post({ 'content-type': 'application/json' }, JSON.stringify({ title: 'x'.repeat(200_000) }))).status, 413)
  })
  it('malformed ids are rejected before reaching the database', async () => {
    for (const id of ['abc', '1; drop table notes', '../../etc/passwd']) {
      const r = await t.api('GET', `/api/ai/conversations/${encodeURIComponent(id)}`, { token: alice.token })
      assert.equal(r.status, 400)
    }
  })
  it('errors never leak internals', async () => {
    const r = await t.api('GET', '/api/ai/conversations/00000000-0000-4000-8000-0000000000ff', { token: alice.token })
    assert.equal(r.status, 404)
    assert.doesNotMatch(JSON.stringify(r.body), /stack|supabase\.co|sk-test/i)
  })
})

describe('per-IP rate limit', () => {
  it('uses X-Forwarded-For only when TRUST_PROXY is on', async () => {
    const trusted = await boot({ store, cfg: testConfig({ trustProxy: true, limits: { ipPerMinute: 3 } }) })
    try {
      const b = new URL((await trusted.api('GET', '/health', { raw: true })).url).origin // 1 request, client "socket"
      const codes = []
      for (const ip of ['1.1.1.1', '1.1.1.1', '1.1.1.1', '1.1.1.1', '2.2.2.2']) codes.push((await fetch(`${b}/health`, { headers: { 'x-forwarded-for': ip } })).status)
      assert.deepEqual(codes, [200, 200, 200, 429, 200], 'client 1 is throttled after 3, client 2 is not')
    } finally { trusted.close() }
    const direct = await boot({ store, cfg: testConfig({ trustProxy: false, limits: { ipPerMinute: 3 } }) })
    try {
      const b = new URL((await direct.api('GET', '/health', { raw: true })).url).origin
      const codes = []
      for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) codes.push((await fetch(`${b}/health`, { headers: { 'x-forwarded-for': ip } })).status)
      assert.ok(codes.includes(429), 'a spoofed header cannot dodge the limit when the proxy is not trusted')
    } finally { direct.close() }
  })
})

describe('token authentication (real auth.js with a fake Supabase)', () => {
  const cfg = { supabaseUrl: 'https://x.supabase.co', anonKey: 'anon' }
  const tok = 'aaaa.bbbb.cccc'
  const req = (h) => ({ headers: h })
  const reply = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body })
  it('rejects missing and malformed headers without calling Supabase', async () => {
    let called = 0
    const f = async () => { called++; return reply(200, {})() }
    for (const h of [{}, { authorization: 'Basic abc' }, { authorization: 'Bearer notajwt' }, { authorization: 'Bearer a.b' }]) await assert.rejects(authenticate(req(h), cfg, f), { status: 401 })
    assert.equal(called, 0)
  })
  it('401 for an invalid token or unconfirmed email; 503 when Supabase is unreachable or failing', async () => {
    _clearAuthCache()
    const h = req({ authorization: `Bearer ${tok}` })
    await assert.rejects(authenticate(h, cfg, reply(401, {})), { status: 401 })
    await assert.rejects(authenticate(h, cfg, reply(200, { id: 'u1', email: 'a@b.c' })), { status: 401 })
    await assert.rejects(authenticate(h, cfg, async () => { throw new Error('down') }), { status: 503 })
    await assert.rejects(authenticate(h, cfg, reply(500, {})), { status: 503 })
  })
  it('accepts a confirmed user, takes the id only from Supabase, and caches briefly', async () => {
    _clearAuthCache()
    let calls = 0
    const f = async () => { calls++; return reply(200, { id: 'user-123', email: 'a@b.c', email_confirmed_at: '2026-01-01' })() }
    const a = await authenticate(req({ authorization: `Bearer ${tok}`, 'x-user-id': 'attacker' }), cfg, f)
    const b = await authenticate(req({ authorization: `Bearer ${tok}` }), cfg, f)
    assert.equal(a.user.id, 'user-123')
    assert.equal(b.user.id, 'user-123')
    assert.equal(calls, 1)
  })
})
