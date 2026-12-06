import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { LLMError, streamCompletion } from '../src/llm.js'
import { authenticate, HttpError, _clearAuthCache } from '../src/auth.js'
import { RateLimiter } from '../src/ratelimit.js'
import { ProposalFilter, validateCitations } from '../src/validate.js'
import { startOfDayMs, todayIn, iso } from '../src/time.js'
import { testConfig } from './helpers.js'

const sseBody = (frames) => new ReadableStream({ start(c) { for (const f of frames) c.enqueue(new TextEncoder().encode(f)); c.close() } })
const openai = (...t) => [...t.map((x) => `data: ${JSON.stringify({ choices: [{ delta: { content: x } }] })}\n\n`), 'data: [DONE]\n\n']
const anth = (...t) => [...t.map((x) => `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: x } })}\n\n`), 'data: {"type":"message_stop"}\n\n']
const collect = async (it) => { let s = ''; for await (const c of it) s += c; return s }
const cfgFor = (provider, retries = 2) => { const c = testConfig(); return { ...c, llm: { ...c.llm, provider, retries, baseUrl: 'http://llm.test', timeoutMs: 2000 } } }
const noSleep = { sleep: async () => {} }

describe('LLM adapters', () => {
  it('streams OpenAI-compatible and Anthropic formats, key only in the request header', async () => {
    let seen
    const f = (frames) => async (url, init) => { seen = { url, init }; return new Response(sseBody(frames), { status: 200 }) }
    assert.equal(await collect(streamCompletion(cfgFor('openai'), { system: 's', messages: [{ role: 'user', content: 'q' }] }, { fetchImpl: f(openai('Hel', 'lo')) })), 'Hello')
    assert.equal(seen.url, 'http://llm.test/chat/completions')
    assert.match(seen.init.headers.authorization, /^Bearer sk-test/)
    assert.doesNotMatch(seen.init.body, /sk-test/)
    assert.equal(await collect(streamCompletion(cfgFor('anthropic'), { system: 's', messages: [{ role: 'user', content: 'q' }] }, { fetchImpl: f(anth('A', 'B')) })), 'AB')
    assert.equal(seen.url, 'http://llm.test/v1/messages')
    assert.ok(seen.init.headers['x-api-key'])
    assert.equal(JSON.parse(seen.init.body).system, 's')
  })
  it('retries 429 honouring Retry-After, then succeeds', async () => {
    let n = 0, waited = []
    const fetchImpl = async () => (++n < 3 ? new Response('slow down', { status: 429, headers: { 'retry-after': '2' } }) : new Response(sseBody(openai('ok')), { status: 200 }))
    const out = await collect(streamCompletion(cfgFor('openai'), { system: 's', messages: [] }, { fetchImpl, sleep: async (ms) => waited.push(ms) }))
    assert.equal(out, 'ok'); assert.equal(n, 3); assert.deepEqual(waited, [2000, 2000])
  })
  it('gives up after the retry budget with llm_rate_limited', async () => {
    const fetchImpl = async () => new Response('x', { status: 429 })
    await assert.rejects(collect(streamCompletion(cfgFor('openai', 1), { system: 's', messages: [] }, { fetchImpl, ...noSleep })), (e) => e instanceof LLMError && e.code === 'llm_rate_limited')
  })
  it('an empty completion is retried, then succeeds; if it stays empty the cause is kept for the log', async () => {
    const empty = () => new Response(sseBody([`data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant' }, finish_reason: 'stop' }] })}\n\n`, 'data: [DONE]\n\n']), { status: 200 })
    let n = 0
    const out = await collect(streamCompletion(cfgFor('openai'), { system: 's', messages: [] }, { fetchImpl: async () => (++n < 2 ? empty() : new Response(sseBody(openai('real answer')), { status: 200 })), ...noSleep }))
    assert.equal(out, 'real answer'); assert.equal(n, 2)
    await assert.rejects(collect(streamCompletion(cfgFor('openai', 1), { system: 's', messages: [] }, { fetchImpl: async () => empty(), ...noSleep })),
      (e) => e instanceof LLMError && e.code === 'llm_bad_response' && /empty completion \(finish_reason=stop\)/.test(e.message))
  })
  it('an error delivered inside a 200 stream keeps its meaning (also when wrapped in an array) and is retried', async () => {
    const err = (obj) => new Response(sseBody([`data: ${JSON.stringify(obj)}\n\n`]), { status: 200 })
    let n = 0
    const out = await collect(streamCompletion(cfgFor('openai'), { system: 's', messages: [] }, { fetchImpl: async () => (++n === 1 ? err([{ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }]) : new Response(sseBody(openai('ok')), { status: 200 })), ...noSleep }))
    assert.equal(out, 'ok'); assert.equal(n, 2)
    await assert.rejects(collect(streamCompletion(cfgFor('openai', 0), { system: 's', messages: [] }, { fetchImpl: async () => err({ error: { code: 429, message: 'quota' } }), ...noSleep })), (e) => e.code === 'llm_rate_limited')
    await assert.rejects(collect(streamCompletion(cfgFor('openai', 0), { system: 's', messages: [] }, { fetchImpl: async () => err({ error: { code: 503, status: 'UNAVAILABLE', message: 'busy' } }), ...noSleep })), (e) => e.code === 'llm_unavailable')
    await assert.rejects(collect(streamCompletion(cfgFor('openai', 0), { system: 's', messages: [] }, { fetchImpl: async () => err({ error: { code: 400, message: 'bad request detail' } }), ...noSleep })), (e) => e.code === 'llm_bad_response' && /bad request detail/.test(e.message))
  })
  it('failures carry a short safe reason code (enum only), never the provider text or any key', async () => {
    const body = JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. key=AIzaSyFAKEFAKEFAKEFAKEFAKEFAKE1234567', details: [{ reason: 'API_KEY_INVALID' }] } })
    const e = await collect(streamCompletion(cfgFor('openai', 0), { system: 's', messages: [] }, { fetchImpl: async () => new Response(body, { status: 400 }), ...noSleep })).catch((x) => x)
    assert.equal(e.code, 'llm_bad_response')
    assert.equal(e.detail, 'http_400_INVALID_ARGUMENT/API_KEY_INVALID')
    assert.match(e.detail, /^[A-Za-z0-9_./-]+$/)
    const q = await collect(streamCompletion(cfgFor('openai', 0), { system: 's', messages: [] }, { fetchImpl: async () => new Response('<html>nope</html>', { status: 429 }), ...noSleep })).catch((x) => x)
    assert.equal(q.detail, 'http_429')
  })
  it('Gemini 400 FAILED_PRECONDITION (free tier not available from this region) gets its own clear, non-retried error', async () => {
    let n = 0
    const body = JSON.stringify({ error: { code: 400, status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } })
    const e = await collect(streamCompletion(cfgFor('openai', 2), { system: 's', messages: [] }, { fetchImpl: async () => { n++; return new Response(body, { status: 400 }) }, ...noSleep })).catch((x) => x)
    assert.equal(e.code, 'llm_region')
    assert.equal(e.detail, 'http_400_FAILED_PRECONDITION')
    assert.equal(n, 1, 'not retried: the same server would be refused again')
    const { llmUserMessage } = await import('../src/llm.js')
    assert.match(llmUserMessage('llm_region'), /region/i)
    assert.doesNotMatch(llmUserMessage('llm_region'), /AIza|sk-|key=/)
  })
  it('maps 5xx, auth errors, network failure and timeouts', async () => {
    const run = (fetchImpl, retries = 0) => collect(streamCompletion(cfgFor('openai', retries), { system: 's', messages: [] }, { fetchImpl, ...noSleep }))
    await assert.rejects(run(async () => new Response('', { status: 503 })), { code: 'llm_unavailable' })
    await assert.rejects(run(async () => new Response('', { status: 401 })), { code: 'llm_misconfigured' })
    await assert.rejects(run(async () => { throw new TypeError('fetch failed') }), { code: 'llm_unavailable' })
    await assert.rejects(run((_u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('t', 'TimeoutError'))))), { code: 'llm_timeout' })
  })
  it('does not retry (or duplicate text) after output has started', async () => {
    let n = 0
    const fetchImpl = async () => { n++; return new Response((() => { let i = 0; return new ReadableStream({ pull(c) { if (i++ === 0) c.enqueue(new TextEncoder().encode(openai('partial')[0])); else c.error(new Error('reset')) } }) })(), { status: 200 }) }
    let got = ''
    await assert.rejects((async () => { for await (const c of streamCompletion(cfgFor('openai'), { system: 's', messages: [] }, { fetchImpl, ...noSleep })) got += c })(), { code: 'llm_unavailable' })
    assert.equal(got, 'partial'); assert.equal(n, 1)
  })
})

describe('auth', () => {
  const cfg = testConfig()
  const tok = 'aaaa1111.bbbb2222.cccc3333'
  const req = (h) => ({ headers: h })
  it('takes identity only from Supabase Auth and requires a confirmed email', async () => {
    _clearAuthCache()
    const ok = async () => new Response(JSON.stringify({ id: 'u1', email: 'a@b.c', email_confirmed_at: '2026-01-01' }), { status: 200 })
    assert.equal((await authenticate(req({ authorization: `Bearer ${tok}` }), cfg, ok)).user.id, 'u1')
    _clearAuthCache()
    const unconf = async () => new Response(JSON.stringify({ id: 'u1' }), { status: 200 })
    await assert.rejects(authenticate(req({ authorization: `Bearer ${tok}` }), cfg, unconf), { status: 401 })
    _clearAuthCache()
    await assert.rejects(authenticate(req({ authorization: `Bearer ${tok}` }), cfg, async () => new Response('', { status: 401 })), { status: 401 })
    await assert.rejects(authenticate(req({}), cfg, ok), (e) => e instanceof HttpError && e.status === 401)
    await assert.rejects(authenticate(req({ authorization: 'Bearer not-a-jwt' }), cfg, ok), { status: 401 })
  })
})

describe('units', () => {
  it('rate limiter: minute window, concurrency, daily cap', () => {
    let now = 0
    const rl = new RateLimiter({ perMinute: 2, perDay: 3, maxConcurrent: 1, now: () => now })
    const a = rl.acquire('u'); assert.ok(a.ok)
    assert.equal(rl.acquire('u').reason, 'concurrency'); a.release()
    rl.acquire('u').release()
    assert.equal(rl.acquire('u').reason, 'minute')
    now = 61_000
    assert.ok(rl.acquire('u').ok === true)
    assert.equal(rl.acquire('u').ok, false)
  })
  it('proposal filter hides the block even when split across chunks', () => {
    const f = new ProposalFilter(); let shown = ''
    for (const c of ['Sure. <prop', 'osals>[{"a":1}]</prop', 'osals>']) shown += f.push(c)
    shown += f.flush()
    assert.equal(shown, 'Sure. ')
    const g = new ProposalFilter(); let s2 = ''
    for (const c of ['a < b and <', 'p>x']) s2 += g.push(c)
    assert.equal(s2 + g.flush(), 'a < b and <p>x')
  })
  it('citations are renumbered by first use and unknown refs dropped', () => {
    const src = [{ ref: 'S1', kind: 'note', key: 'k', title: 'A' }, { ref: 'T1', kind: 'task', key: 'k2', title: 'B' }]
    const r = validateCitations('x [T1] y [S1] z [T1] w [S7]', src)
    assert.equal(r.text, 'x [1] y [2] z [1] w')
    assert.deepEqual(r.sources.map((s) => [s.ref, s.title]), [['1', 'B'], ['2', 'A']])
  })
  it('handles grouped citations', () => {
    const src = [{ ref: 'S1', kind: 'note', key: 'a', title: 'A' }, { ref: 'S2', kind: 'note', key: 'b', title: 'B' }]
    const r = validateCitations('x [S1, S2] y [S2][S9] z [S5, S9]', src)
    assert.equal(r.text, 'x [1][2] y [2] z')
  })
  it('time zone day boundaries', () => {
    assert.equal(iso(startOfDayMs('2026-12-05', 'Asia/Kolkata')), '2026-12-04T18:30:00Z')
    assert.equal(todayIn('Asia/Kolkata', Date.parse('2026-12-04T20:00:00Z')), '2026-12-05')
    assert.equal(iso(startOfDayMs('2026-03-08', 'America/New_York')), '2026-03-08T05:00:00Z')
  })
})
