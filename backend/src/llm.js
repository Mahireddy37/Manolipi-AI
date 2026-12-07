// Provider adapters. Both stream text deltas and map every failure to a small set of user-safe codes.
// The API key is only ever placed in the outbound request header; it is never logged or returned.

export class LLMError extends Error {
  // detail: a short machine-readable reason (letters, digits, _ . / - only) that is safe to show next to the user-facing message,
  // e.g. "http_400_INVALID_ARGUMENT". It never contains provider text, prompts or keys.
  constructor(code, message, { status, retryAfterMs, retryable = false, detail } = {}) {
    super(message)
    Object.assign(this, { code, status, retryAfterMs, retryable, detail })
  }
}

const safeToken = (s) => String(s ?? '').replace(/[^A-Za-z0-9_./-]/g, '').slice(0, 48)
/** Provider error bodies carry an enum such as INVALID_ARGUMENT or RESOURCE_EXHAUSTED; keep only that, never the free text. */
function reasonOf(bodyText) {
  try {
    const j = JSON.parse(bodyText)
    const e = (Array.isArray(j) ? j[0] : j)?.error
    const d = Array.isArray(e?.details) ? e.details.find((x) => typeof x?.reason === 'string')?.reason : ''
    return [safeToken(e?.status ?? e?.type), safeToken(d)].filter(Boolean).join('/')
  } catch { return '' }
}

const USER_MESSAGES = {
  llm_timeout: 'The AI provider took too long to respond. Please try again.',
  llm_rate_limited: 'The AI provider is rate-limiting requests (free tiers have strict limits). Wait a moment and try again.',
  llm_unavailable: 'The AI provider is temporarily unavailable. Please try again shortly.',
  llm_misconfigured: 'The AI provider rejected the server configuration. Ask the administrator to check the LLM settings.',
  llm_bad_response: 'The AI provider returned an unexpected response. Please try again.',
  llm_region: 'The AI provider refused the request from where this server is hosted (Google limits the free Gemini tier by region). The administrator needs to host the backend in a supported region or enable billing on the Google project.',
}
export const llmUserMessage = (code) => USER_MESSAGES[code] ?? USER_MESSAGES.llm_unavailable

function classify(status, bodyText, headers) {
  const reason = reasonOf(bodyText)
  const detail = `http_${status}${reason ? '_' + reason : ''}`
  const ra = Number(headers?.get?.('retry-after'))
  const retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 8000) : undefined
  if (status === 429) return new LLMError('llm_rate_limited', `HTTP 429`, { status, retryAfterMs, retryable: true, detail })
  if (status === 408 || status === 504) return new LLMError('llm_timeout', `HTTP ${status}`, { status, retryable: true, detail })
  if (status >= 500 || status === 529) return new LLMError('llm_unavailable', `HTTP ${status}`, { status, retryAfterMs, retryable: true, detail })
  // Gemini answers 400 FAILED_PRECONDITION when the free tier is not available for the caller's region or project. Retrying cannot help.
  if (status === 400 && /FAILED_PRECONDITION/.test(reason)) return new LLMError('llm_region', 'HTTP 400 FAILED_PRECONDITION (region or project not eligible)', { status, detail })
  if (status === 401 || status === 403 || status === 404) return new LLMError('llm_misconfigured', `HTTP ${status}`, { status, detail })
  return new LLMError('llm_bad_response', `HTTP ${status} ${String(bodyText).slice(0, 120).replace(/\s+/g, ' ')}`, { status, detail })
}

async function* sse(res, idleMs, signal) {
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise((_, rej) => setTimeout(() => rej(new LLMError('llm_timeout', 'stream idle', { retryable: false })), idleMs)),
      ])
      if (chunk.done) break
      buf += dec.decode(chunk.value, { stream: true })
      let i
      while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, i)
        buf = buf.slice(i).replace(/^\r?\n\r?\n/, '')
        const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
        if (data) yield data
      }
      if (signal?.aborted) break
    }
  } finally {
    try { await reader.cancel() } catch { /* ignore */ }
  }
}

function buildRequest(llm, { system, messages }) {
  if (llm.provider === 'anthropic') {
    return {
      url: `${llm.baseUrl}/v1/messages`,
      headers: { 'content-type': 'application/json', 'x-api-key': llm.apiKey, 'anthropic-version': '2023-06-01' },
      body: { model: llm.model, max_tokens: llm.maxTokens, system, messages, stream: true },
    }
  }
  return {
    url: `${llm.baseUrl}/chat/completions`,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${llm.apiKey}` },
    body: { model: llm.model, max_tokens: llm.maxTokens, messages: [{ role: 'system', content: system }, ...messages], stream: true },
  }
}

function deltaOf(llm, data) {
  if (data === '[DONE]') return { done: true }
  let j
  try { j = JSON.parse(data) } catch { return {} }
  if (llm.provider === 'anthropic') {
    if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') return { text: j.delta.text }
    if (j.type === 'message_stop') return { done: true }
    if (j.type === 'error') throw new LLMError(j.error?.type === 'overloaded_error' ? 'llm_unavailable' : j.error?.type === 'rate_limit_error' ? 'llm_rate_limited' : 'llm_bad_response', 'stream error')
    return {}
  }
  if (Array.isArray(j)) j = j[0] ?? {} // some providers wrap a streamed error in an array
  if (j.error) {
    const code = Number(j.error.code ?? j.error.status), word = String(j.error.status ?? j.error.type ?? '')
    if (code === 429 || /RESOURCE_EXHAUSTED|rate_limit/i.test(word)) throw new LLMError('llm_rate_limited', 'HTTP 429 (in stream)', { status: 429, retryable: true, detail: 'stream_429' })
    if (code >= 500 || /UNAVAILABLE|INTERNAL|overloaded/i.test(word)) throw new LLMError('llm_unavailable', `HTTP ${code || 503} (in stream)`, { status: code || 503, retryable: true, detail: `stream_${code || 503}` })
    throw new LLMError('llm_bad_response', `stream error ${code || word} ${String(j.error.message ?? '').slice(0, 120).replace(/\s+/g, ' ')}`, { detail: `stream_${safeToken(code || word) || 'error'}` })
  }
  const c = j.choices?.[0]
  const t = c?.delta?.content
  const finish = typeof c?.finish_reason === 'string' ? c.finish_reason : undefined
  return typeof t === 'string' && t ? { text: t, finish } : finish ? { finish } : {}
}

/**
 * Streams the completion. Connection-time failures (429/5xx/network/timeout before the first byte) are retried with
 * backoff, honouring Retry-After. Once text has started flowing a failure is surfaced, not retried (no duplicate text).
 */
export async function* streamCompletion(cfg, req, { fetchImpl = fetch, signal, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const llm = cfg.llm
  const r = buildRequest(llm, req)
  let attempt = 0
  for (;;) {
    // A real (ref'd) timer, cleared when this attempt ends: AbortSignal.timeout() is unref'd, so a request that is only
    // waiting on it can let the process exit before the timeout ever fires.
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), llm.timeoutMs)
    const timeout = ctl.signal
    try {
      const sig = signal ? AbortSignal.any([signal, timeout]) : timeout
      let res
      try {
        res = await fetchImpl(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: sig })
        if (!res.ok) throw classify(res.status, await res.text().catch(() => ''), res.headers)
      } catch (e) {
        const err = e instanceof LLMError ? e : signal?.aborted ? e : timeout.aborted ? new LLMError('llm_timeout', 'timeout', { retryable: true }) : new LLMError('llm_unavailable', 'network', { retryable: true })
        if (signal?.aborted) throw e
        if (err.retryable && attempt < llm.retries) {
          attempt++
          await sleep(err.retryAfterMs ?? Math.min(500 * 2 ** attempt, 4000))
          continue
        }
        throw err
      }
      let started = false, finish = ''
      try {
        for await (const data of sse(res, Math.min(llm.timeoutMs, 20000), sig)) {
          const d = deltaOf(llm, data)
          if (d.finish) finish = d.finish
          if (d.text) { started = true; yield d.text }
          if (d.done) break
        }
        // A completion that ended without a single character (provider hiccup, filtered or cut-off output) is not an answer:
        // nothing has been shown yet, so it is safe to ask again.
        if (!started) throw new LLMError('llm_bad_response', `empty completion${finish ? ` (finish_reason=${finish})` : ''}`, { retryable: true, detail: `empty_${safeToken(finish) || 'unknown'}` })
        return
      } catch (e) {
        if (signal?.aborted) throw e
        const err = e instanceof LLMError ? e : timeout.aborted ? new LLMError('llm_timeout', 'timeout') : new LLMError('llm_unavailable', 'stream interrupted')
        if (!started && err.code !== 'llm_misconfigured' && attempt < llm.retries) {
          attempt++
          await sleep(Math.min(500 * 2 ** attempt, 4000))
          continue
        }
        throw err
      }
    } finally { clearTimeout(timer) }
  }
}
