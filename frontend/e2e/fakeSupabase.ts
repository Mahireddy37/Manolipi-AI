// A small in-memory stand-in for Supabase Auth + PostgREST + the assistant backend, installed with page.route().
// It exists so the browser tests can run offline and deterministically. It is NOT evidence about real RLS: that is covered
// by backend/tests/db-rls.test.js (real schema in an isolated Postgres) and by e2e/live.spec.ts (real Supabase, opt-in).
import type { BrowserContext, Route, WebSocketRoute } from '@playwright/test'

export const SB = 'https://e2e.supabase.test'
export const API = 'https://e2e-api.test'

type Row = Record<string, unknown>
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (u: { id: string; email: string }) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }

export interface Logged { method: string; table: string; url: string }

export class FakeSupabase {
  users = new Map<string, { id: string; email: string; password: string; name: string; confirmed: boolean }>()
  tables = new Map<string, Row[]>()
  log: Logged[] = []
  authLog: string[] = []
  failTables = new Set<string>() // GET/POST/DELETE on these tables answer HTTP 500
  failAuthUser = false // GET /auth/v1/user answers 401 (expired session)
  offline = false
  delay = { auth: 0, rest: 0 } // ms before answering, as on a slow network
  realtimeRefuses = false // channel joins are refused (as when the server-side Realtime setup is missing)
  private sockets = new Set<{ ws: WebSocketRoute; topics: Set<string> }>()
  private n = 0

  addUser(email: string, password = 'Password123!', name = email.split('@')[0], confirmed = true) {
    const id = `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`
    const ws = `10000000-0000-4000-8000-${String(this.n).padStart(12, '0')}`
    this.users.set(email, { id, email, password, name, confirmed })
    this.rows('workspaces').push({ id: ws, owner_id: id })
    this.rows('workspace_members').push({ workspace_id: ws, user_id: id, role: 'owner' })
    this.rows('profiles').push({ id, display_name: name, timezone: 'Asia/Kolkata' })
    this.rows('user_settings').push({ user_id: id, theme: 'system', large_text: false, high_contrast: false, reduce_motion: false, ai_enabled: true, ai_cloud_consent: false, ai_minimal_context: true })
    return { id, workspaceId: ws }
  }
  rows(t: string) { if (!this.tables.has(t)) this.tables.set(t, []); return this.tables.get(t)! }
  count(t: string, where: (r: Row) => boolean = () => true) { return this.rows(t).filter(where).length }
  ofUser(email: string) { const u = this.users.get(email)!; return { ...u, workspaceId: this.rows('workspace_members').find((m) => m.user_id === u.id)!.workspace_id as string } }

  /** Closes every Realtime connection, as a network drop would. The app is expected to reconnect by itself. */
  dropRealtime() { for (const s of this.sockets) void s.ws.close({ code: 1006 }); this.sockets.clear() }
  /** Number of channels currently joined across all open pages. */
  get joinedChannels() { let n = 0; for (const s of this.sockets) n += s.topics.size; return n }
  /** What the database trigger does in production: tell listeners of the workspace which rows of which table changed. */
  broadcast(table: string, op: string, rows: Row[], origin: string | null) {
    const kind = ({ folders: 'folders', notes: 'notes', tasks: 'tasks', calendar_events: 'events', reminders: 'reminders', notifications: 'notifications' } as Record<string, string>)[table]
    const ws = rows.find((r) => r.workspace_id)?.workspace_id as string | undefined
    if (!kind || !ws) return
    const payload = { t: kind, op, ids: rows.map((r) => r.id), eid: `e${Date.now()}-${Math.random().toString(36).slice(2)}`, o: origin, at: new Date().toISOString() }
    for (const s of this.sockets) if (s.topics.has(`realtime:workspace:${ws}`)) s.ws.send(JSON.stringify([null, null, `realtime:workspace:${ws}`, 'broadcast', { type: 'broadcast', event: 'change', payload }]))
  }
  private onSocket(ws: WebSocketRoute) {
    const entry = { ws, topics: new Set<string>() }
    this.sockets.add(entry)
    ws.onClose(() => this.sockets.delete(entry))
    ws.onMessage((raw) => {
      let m: [string | null, string | null, string, string, Record<string, unknown>]
      try { m = JSON.parse(String(raw)) } catch { return }
      const [joinRef, ref, topic, event] = m
      const reply = (status: string, response: unknown) => ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status, response }]))
      if (event === 'heartbeat') return ws.send(JSON.stringify([null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }]))
      if (event === 'phx_join') {
        if (this.realtimeRefuses) return reply('error', { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' })
        entry.topics.add(topic)
        return reply('ok', { postgres_changes: [] })
      }
      if (event === 'phx_leave') { entry.topics.delete(topic); reply('ok', {}) }
    })
  }

  async install(ctx: BrowserContext) {
    await ctx.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => this.onSocket(ws))
    await ctx.route(`${SB}/**`, (r) => this.handle(r))
    await ctx.route(`${API}/**`, (r) => r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ conversations: [] }) }))
  }

  private json(r: Route, status: number, body: unknown, extra: Record<string, string> = {}) {
    return r.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json', ...extra }, body: body === undefined ? '' : JSON.stringify(body) })
  }

  private match(row: Row, params: URLSearchParams) {
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
      const m = /^(eq|in|gte|lte|is)\.(.*)$/.exec(v)
      if (!m) continue
      const cell = row[k]
      if (m[1] === 'eq' && String(cell) !== m[2]) return false
      if (m[1] === 'in' && !m[2].replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(cell))) return false
      if (m[1] === 'gte' && !(String(cell) >= m[2])) return false
      if (m[1] === 'lte' && !(String(cell) <= m[2])) return false
    }
    return true
  }

  private async handle(r: Route) {
    const req = r.request()
    const url = new URL(req.url())
    const method = req.method()
    if (method === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS })
    const wait = url.pathname.startsWith('/auth/') ? this.delay.auth : this.delay.rest
    if (wait) await new Promise((done) => setTimeout(done, wait))
    if (this.offline) return r.abort('internetdisconnected')
    if (url.pathname.startsWith('/auth/')) this.authLog.push(`${method} ${url.pathname}`)

    if (url.pathname.startsWith('/auth/v1/')) return this.auth(r, url, method)

    const table = url.pathname.replace('/rest/v1/', '').split('/')[0]
    this.log.push({ method, table, url: url.pathname + url.search })
    if (this.failTables.has(table)) return this.json(r, 500, { code: 'XX000', message: 'injected failure' })
    const list = this.rows(table)
    const body = () => { try { return JSON.parse(req.postData() || 'null') } catch { return null } }

    if (method === 'GET' || method === 'HEAD') {
      const out = list.filter((x) => this.match(x, url.searchParams))
      if ((req.headers().accept ?? '').includes('vnd.pgrst.object')) return out.length === 1 ? this.json(r, 200, out[0]) : this.json(r, 406, { code: 'PGRST116', message: 'no rows', details: '', hint: null })
      return this.json(r, 200, out)
    }
    if (method === 'POST') {
      const incoming = ([] as Row[]).concat(body() ?? [])
      const conflict = url.searchParams.get('on_conflict')?.split(',')
      const prefer = req.headers().prefer ?? ''
      for (const row of incoming) {
        const keys = conflict ?? (row.id !== undefined ? ['id'] : null)
        const hit = keys ? list.find((x) => keys.every((k) => x[k] === row[k])) : undefined
        if (hit) { if (!prefer.includes('ignore-duplicates')) Object.assign(hit, row) } else list.push({ revision: 1, updated_at: new Date().toISOString(), ...row })
      }
      this.broadcast(table, 'INSERT', incoming.map((row) => list.find((x) => x.id === row.id) ?? row), req.headers()['x-client-id'] ?? null)
      return r.fulfill({ status: 201, headers: CORS, body: '' })
    }
    if (method === 'PATCH') {
      const hit = list.filter((y) => this.match(y, url.searchParams))
      for (const x of hit) Object.assign(x, body())
      this.broadcast(table, 'UPDATE', hit, req.headers()['x-client-id'] ?? null)
      return r.fulfill({ status: 204, headers: CORS, body: '' })
    }
    if (method === 'DELETE') {
      const keep = list.filter((x) => !this.match(x, url.searchParams))
      const gone = list.filter((x) => this.match(x, url.searchParams))
      this.tables.set(table, keep)
      this.broadcast(table, 'DELETE', gone, req.headers()['x-client-id'] ?? null)
      return r.fulfill({ status: 204, headers: CORS, body: '' })
    }
    return this.json(r, 405, {})
  }

  private async auth(r: Route, url: URL, method: string) {
    const body = (() => { try { return JSON.parse(r.request().postData() || '{}') } catch { return {} } })()
    const userJson = (u: { id: string; email: string; name: string; confirmed: boolean }) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.confirmed ? '2026-01-01T00:00:00Z' : null, user_metadata: { name: u.name }, app_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
    const session = (u: { id: string; email: string; name: string; confirmed: boolean }) => ({ access_token: jwt(u), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: `refresh-${u.id}`, user: userJson(u) })
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const u = [...this.users.values()].find((x) => `refresh-${x.id}` === body.refresh_token)
        return u ? this.json(r, 200, session(u)) : this.json(r, 400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' })
      }
      const u = this.users.get(String(body.email ?? '').trim())
      if (!u || u.password !== body.password) return this.json(r, 400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials', message: 'Invalid login credentials' })
      if (!u.confirmed) return this.json(r, 400, { code: 'email_not_confirmed', error_code: 'email_not_confirmed', msg: 'Email not confirmed', message: 'Email not confirmed' })
      return this.json(r, 200, session(u))
    }
    if (url.pathname === '/auth/v1/user' && method === 'GET') {
      if (this.failAuthUser) return this.json(r, 401, { code: 'bad_jwt', message: 'invalid JWT' })
      const tok = (r.request().headers().authorization ?? '').replace('Bearer ', '')
      const sub = JSON.parse(Buffer.from(tok.split('.')[1] ?? 'e30', 'base64url').toString() || '{}').sub
      const u = [...this.users.values()].find((x) => x.id === sub)
      return u ? this.json(r, 200, userJson(u)) : this.json(r, 401, { code: 'bad_jwt', message: 'invalid JWT' })
    }
    if (url.pathname === '/auth/v1/signup') {
      const email = String(body.email ?? '')
      if (this.users.has(email)) return this.json(r, 422, { code: 'user_already_exists', message: 'User already registered' })
      const created = this.addUser(email, String(body.password), String(body.data?.name ?? email), false) // must confirm by email first
      const u = this.users.get(email)!
      void created
      return this.json(r, 200, userJson(u)) // no session until the email is confirmed
    }
    if (url.pathname === '/auth/v1/logout') return r.fulfill({ status: 204, headers: CORS, body: '' })
    if (url.pathname === '/auth/v1/recover') return this.json(r, 200, {})
    if (url.pathname === '/auth/v1/resend') return this.json(r, 200, {})
    return this.json(r, 404, { message: 'not handled by the fake' })
  }
}
