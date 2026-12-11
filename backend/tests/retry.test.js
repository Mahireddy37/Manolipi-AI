// Retrying after a provider failure: the question must not reach the model twice, and a rate-limited provider must not be hit
// with optional extra calls (free-tier quotas are per minute).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { LLMError } from '../src/llm.js'
import { addUser, boot, newStore } from './helpers.js'

describe('retry after a failed turn', () => {
  it('the retried question is sent to the model once, not twice', async () => {
    const s = newStore(), u = addUser(s)
    let n = 0
    const t = await boot({ store: s, llm: () => { if (++n === 1) throw new LLMError('llm_unavailable', 'down'); return 'Here is your answer.' } })
    const first = await t.chat(u.token, { message: 'details for tomorrow i want to go for a trip' })
    assert.equal(first.error.code, 'llm_unavailable')
    const second = await t.chat(u.token, { message: 'details for tomorrow i want to go for a trip', conversationId: first.error.conversationId })
    assert.equal(second.text, 'Here is your answer.')
    const sent = t.calls.at(-1).messages
    assert.equal(sent.filter((m) => m.role === 'user').length, 1, 'one user message, not the failed copy plus the retry')
    assert.equal(sent.length, 1)
    t.close()
  })

  it('after a failed turn the model still sees strictly alternating turns, so the provider never rejects the request shape', async () => {
    const s = newStore(), u = addUser(s)
    let n = 0
    const t = await boot({ store: s, llm: () => { if (++n === 1) throw new LLMError('llm_unavailable', 'down'); return 'ok' } })
    try {
      const first = await t.chat(u.token, { message: 'plan my trip' })
      await t.chat(u.token, { message: 'and the budget?', conversationId: first.error.conversationId })
      const roles = t.calls.at(-1).messages.map((m) => m.role)
      assert.deepEqual(roles, ['user'], 'the unanswered earlier question is dropped rather than sent as a second consecutive user message')
    } finally { t.close() }
  })
})

describe('error reason code reaches the user', () => {
  it('the SSE error event carries the short detail code next to the safe message', async () => {
    const s = newStore(), u = addUser(s)
    const t = await boot({ store: s, llm: () => { throw new LLMError('llm_bad_response', 'HTTP 400 raw text sk-test-secret-key-0123456789', { detail: 'http_400_INVALID_ARGUMENT' }) } })
    try {
      const r = await t.chat(u.token, { message: 'hello workspace' })
      assert.equal(r.error.code, 'llm_bad_response')
      assert.equal(r.error.detail, 'http_400_INVALID_ARGUMENT')
      assert.doesNotMatch(JSON.stringify(r.events), /sk-test|raw text/)
    } finally { t.close() }
  })
})

describe('provider rate limiting', () => {
  it('after a 429 the optional rewrite call is skipped for a while, so the answer call gets the quota', async () => {
    const s = newStore(), u = addUser(s)
    let n = 0
    const t = await boot({ store: s, llm: () => { if (++n === 1) throw new LLMError('llm_rate_limited', 'HTTP 429'); return 'Answered.' } })
    try {
      const first = await t.chat(u.token, { message: 'zzqx unmatched question' }) // no record matches: normally one rewrite call plus the answer call
      assert.equal(first.error.code, 'llm_rate_limited')
      assert.equal(t.ucalls.length, 1, 'the rewrite was tried once before the limit was known')
      const second = await t.chat(u.token, { message: 'zzqx unmatched question' })
      assert.equal(second.text, 'Answered.')
      assert.equal(t.ucalls.length, 1, 'no second rewrite while the provider is rate-limiting')
    } finally { t.close() }
  })

  it('a rate limit seen by one app instance does not affect another', async () => {
    const s = newStore(), u = addUser(s)
    const a = await boot({ store: s, llm: () => { throw new LLMError('llm_rate_limited', 'HTTP 429') } })
    const b = await boot({ store: s, llm: () => 'fine' })
    try {
      await a.chat(u.token, { message: 'zzqx unmatched question' })
      await b.chat(u.token, { message: 'zzqx unmatched question' })
      assert.equal(b.ucalls.length, 1, 'a fresh instance still rewrites')
    } finally { a.close(); b.close() }
  })
})
