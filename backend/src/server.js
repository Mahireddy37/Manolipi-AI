// HTTP API for the Minflow assistant. Zero runtime dependencies (node:http).
//   GET    /health
//   GET    /api/ai/conversations                  POST /api/ai/conversations
//   GET    /api/ai/conversations/:id              PATCH|DELETE /api/ai/conversations/:id
//   POST   /api/ai/chat                           (Server-Sent Events: meta, status, delta, done, error)
//   PATCH  /api/ai/proposals/:id                  POST /api/ai/proposals/:id/{confirm,cancel}
//   POST   /api/notifications/test                (signed in: create + push a test notification)
//   POST   /api/push/tick                         (scheduler only: X-Worker-Secret header; one push worker pass)
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { HttpError, authenticate } from './auth.js'
import { cancelProposal, confirmProposal, editProposal, loadConversation, patchConversation, runChat } from './chat.js'
import { loadConfig } from './config.js'
import { SupabaseUserDb, UUID_RE } from './db.js'
import { streamCompletion } from './llm.js'
import { RateLimiter } from './ratelimit.js'
import { makePushService } from './push.js'
import { oneLine } from './sanitize.js'

const MAX_BODY = 96 * 1024

export function makeApp(cfg, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch
  const streamLLM = deps.streamLLM ?? ((c, r, o) => streamCompletion(c, r, { fetchImpl, ...o }))
  const dbFactory = deps.dbFactory ?? ((token, userId) => new SupabaseUserDb(cfg, token, userId, fetchImpl))
  const limiter = deps.limiter ?? new RateLimiter({ perMinute: cfg.limits.perMinute, perDay: cfg.limits.perDay, maxConcurrent: cfg.limits.maxConcurrentPerUser })
  const authFn = deps.authenticate ?? ((req) => authenticate(req, cfg, fetchImpl))
  const push = deps.push !== undefined ? deps.push : makePushService(cfg)
  const sameSecret = (given, want) => { const a = Buffer.from(String(given ?? '')), b = Buffer.from(want); return want.length > 0 && a.length === b.length && timingSafeEqual(a, b) }
  const sweeper = setInterval(() => limiter.sweep(), 600_000)
  sweeper.unref?.()

  const corsFor = (req) => {
    const o = req.headers.origin
    const h = { Vary: 'Origin' }
    if (o && cfg.corsOrigins.includes(o)) {
      h['Access-Control-Allow-Origin'] = o
      h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
      h['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS'
      h['Access-Control-Max-Age'] = '600'
    }
    return h
  }
  // Behind a reverse proxy every request has the proxy's address; with TRUST_PROXY=1 use the last X-Forwarded-For entry (added by that proxy).
  const clientIp = (req) => (cfg.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() : '') || req.socket.remoteAddress
  const baseHeaders = (req) => ({ ...corsFor(req), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })

  const json = (req, res, status, data, extra = {}) => {
    res.writeHead(status, { ...baseHeaders(req), 'Content-Type': 'application/json; charset=utf-8', ...extra })
    res.end(JSON.stringify(data))
  }

  async function readJson(req) {
    const ct = req.headers['content-type'] || ''
    if (!/^application\/json\b/i.test(ct)) throw new HttpError(415, 'unsupported_media_type', 'Send JSON.')
    let size = 0
    const chunks = []
    for await (const c of req) {
      size += c.length
      if (size > MAX_BODY) throw new HttpError(413, 'payload_too_large', 'The request is too large.')
      chunks.push(c)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') } catch { throw new HttpError(400, 'bad_request', 'Invalid JSON.') }
  }

  async function route(req, res, url) {
    const m = req.method
    const p = url.pathname.replace(/\/+$/, '') || '/'
    if (m === 'GET' && p === '/health') return json(req, res, 200, { ok: true, llmConfigured: cfg.missing.length === 0, pushConfigured: !!push })
    if (p === '/api/push/tick' && m === 'POST') {
      if (!push || !push.workerSecret) throw new HttpError(503, 'not_configured', 'Push delivery is not configured on this server.')
      if (!sameSecret(req.headers['x-worker-secret'], push.workerSecret)) throw new HttpError(401, 'unauthenticated', 'Not allowed.')
      return json(req, res, 200, { ok: true, stats: await push.tick() })
    }
    if (p === '/api/notifications/test' && m === 'POST') {
      const { token, user } = await authFn(req)
      const db = dbFactory(token, user.id)
      const id = await db.req('POST', 'rpc/create_test_notification', { body: {} })
      // Delivered now when this server can push; otherwise the scheduled worker sends it on its next pass.
      let pushState = 'queued'
      if (push) { try { pushState = (await push.deliver(id))?.state ?? 'queued' } catch { pushState = 'queued' } }
      return json(req, res, 200, { id, push: pushState })
    }
    if (!p.startsWith('/api/ai/')) throw new HttpError(404, 'not_found', 'Not found.')
    if (cfg.missing.length) throw new HttpError(503, 'not_configured', 'The assistant backend is not configured. Set the required environment variables.')

    const { token, user } = await authFn(req)
    const db = dbFactory(token, user.id)
    const idIn = (s) => { if (!UUID_RE.test(s)) throw new HttpError(400, 'bad_request', 'Invalid id.'); return s.toLowerCase() }
    let mm

    if (p === '/api/ai/chat' && m === 'POST') return chat(req, res, db, user)
    if (p === '/api/ai/conversations' && m === 'GET') {
      const rows = await db.listConversations()
      return json(req, res, 200, { conversations: rows.map((c) => ({ id: c.id, title: c.title, pinned: c.pinned, updatedAt: c.updated_at })) })
    }
    if (p === '/api/ai/conversations' && m === 'POST') {
      const ctx = await db.getContext()
      const body = (await readJson(req)) ?? {}
      const title = oneLine(typeof body.title === 'string' ? body.title : '', 120) || 'New chat'
      const c = await db.createConversation(ctx.workspaceId, title)
      return json(req, res, 201, { conversation: { id: c.id, title: c.title, pinned: c.pinned, updatedAt: c.updated_at } })
    }
    if ((mm = /^\/api\/ai\/conversations\/([^/]+)$/.exec(p))) {
      const id = idIn(mm[1])
      if (m === 'GET') return json(req, res, 200, await loadConversation(db, id))
      if (m === 'PATCH') return json(req, res, 200, { conversation: await patchConversation(db, id, await readJson(req)) })
      if (m === 'DELETE') {
        if (!(await db.getConversation(id))) throw new HttpError(404, 'not_found', 'That conversation was not found.')
        await db.deleteConversation(id)
        return json(req, res, 200, { ok: true })
      }
    }
    if ((mm = /^\/api\/ai\/proposals\/([^/]+)(?:\/(confirm|cancel))?$/.exec(p))) {
      const id = idIn(mm[1])
      if (!mm[2] && m === 'PATCH') return json(req, res, 200, { proposal: await editProposal(db, user.id, id, (await readJson(req)) ?? {}) })
      if (mm[2] === 'confirm' && m === 'POST') return json(req, res, 200, await confirmProposal(db, user.id, id))
      if (mm[2] === 'cancel' && m === 'POST') return json(req, res, 200, { proposal: await cancelProposal(db, user.id, id) })
    }
    throw new HttpError(404, 'not_found', 'Not found.')
  }

  async function chat(req, res, db, user) {
    const body = await readJson(req)
    const slot = limiter.acquire(`user:${user.id}`)
    if (!slot.ok) {
      throw new HttpError(429, 'rate_limited', slot.reason === 'day' ? 'Daily assistant limit reached. Try again tomorrow.' : slot.reason === 'concurrency' ? 'Please wait for the current answer to finish.' : 'You are sending messages too quickly. Wait a moment.', { retryAfter: slot.retryAfterSec })
    }
    const ac = new AbortController()
    res.on('close', () => { if (!res.writableEnded) ac.abort() })
    let opened = false
    const open = () => {
      if (opened) return
      opened = true
      res.writeHead(200, { ...baseHeaders(req), 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    }
    const emit = (event, data) => { open(); if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }
    const ping = setInterval(() => { if (opened && !res.writableEnded) res.write(': ping\n\n') }, 15000)
    try {
      // Validation/authorisation errors thrown before the first emit become normal JSON errors.
      await runChat({ cfg, db, body, emit, signal: ac.signal, streamLLM })
    } catch (e) {
      if (!opened) throw e
      const err = e instanceof HttpError ? e : new HttpError(500, 'internal', 'Something went wrong.')
      emit('error', { code: err.code, message: err.message })
    } finally {
      clearInterval(ping)
      slot.release()
      if (opened && !res.writableEnded) res.end()
    }
  }

  const handler = async (req, res) => {
    const id = Math.random().toString(36).slice(2, 8)
    const t0 = Date.now()
    const url = new URL(req.url, 'http://localhost')
    try {
      if (!limiter.hit(`ip:${clientIp(req)}`, cfg.limits.ipPerMinute)) throw new HttpError(429, 'rate_limited', 'Too many requests.', { retryAfter: 30 })
      if (req.method === 'OPTIONS') { res.writeHead(204, baseHeaders(req)); return res.end() }
      await route(req, res, url)
    } catch (e) {
      const err = e instanceof HttpError ? e : new HttpError(500, 'internal', 'Something went wrong.')
      if (!(e instanceof HttpError)) console.error(`[${id}] unhandled`, e?.name, e?.message)
      if (!res.headersSent) json(req, res, err.status, { error: { code: err.code, message: err.message } }, { ...(err.extra?.retryAfter ? { 'Retry-After': String(err.extra.retryAfter) } : {}), ...(err.status === 413 ? { Connection: 'close' } : {}) }) // do not reuse a connection whose request body was not read
      else if (!res.writableEnded) res.end()
    } finally {
      // Never log bodies, headers or tokens: method, path and status only.
      if (cfg.appEnv !== 'test') console.log(`[${id}] ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`)
    }
  }
  return { handler, limiter, close: () => clearInterval(sweeper) }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cfg = loadConfig()
  if (cfg.missing.length) console.error(`Missing configuration: ${cfg.missing.join(', ')}. The server will answer 503 until it is set.`)
  const { handler } = makeApp(cfg)
  process.on('unhandledRejection', (e) => console.error('unhandledRejection', e?.name, e?.message))
  const server = createServer(handler)
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000).unref() })
  server.listen(cfg.port, () => {
    console.log(`Minflow AI backend on http://localhost:${cfg.port} | provider=${cfg.llm.provider} model=${cfg.llm.model} | key ${cfg.llm.apiKey ? 'set' : 'MISSING'}`)
  })
}
