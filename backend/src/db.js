// Data access for the assistant. Every call is a fixed, parameterised PostgREST request made with the *user's* JWT,
// so RLS applies. The model never sees or writes SQL; callers pass validated values (uuids, ISO dates, plain words).
import { HttpError } from './auth.js'

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

const uuid = (v) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new HttpError(400, 'bad_request', 'Invalid id.')
  return v.toLowerCase()
}
const iso = (v) => {
  if (!ISO_RE.test(v)) throw new Error('bad timestamp')
  return encodeURIComponent(v)
}
/** Search words are reduced to letters/digits/_/- so they can never carry PostgREST filter syntax. */
export const safeWords = (words, max = 12) => [...new Set(words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '')).filter((w) => w.length >= 2))].slice(0, max)
const orIlike = (cols, words) => `or=(${cols.flatMap((c) => words.map((w) => `${c}.ilike.*${w}*`)).join(',')})`
const inList = (ids) => `(${ids.map(uuid).join(',')})`

const TASK_COLS = 'id,title,description,status,priority,due_date,due_time,timezone,due_at,note_id,completed_at,created_at'

export class SupabaseUserDb {
  constructor(cfg, token, userId, fetchImpl = fetch) {
    this.cfg = cfg
    this.token = token
    this.userId = userId
    this.fetch = fetchImpl
  }

  async req(method, path, { body, prefer } = {}) {
    let res
    try {
      res = await this.fetch(`${this.cfg.supabaseUrl}/rest/v1/${path}`, {
        method,
        headers: {
          apikey: this.cfg.anonKey,
          Authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
          ...(prefer ? { Prefer: prefer } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      })
    } catch {
      throw new HttpError(503, 'db_unavailable', 'The workspace database is unreachable. Try again shortly.')
    }
    if (res.status === 401) throw new HttpError(401, 'unauthenticated', 'Your session has expired. Sign in again.')
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      let j = null
      try { j = JSON.parse(t) } catch { /* not json */ }
      if (res.status === 403 || j?.code === '42501') throw new HttpError(403, 'forbidden', 'You do not have access to that record.')
      if (j?.code === 'P0002') throw new HttpError(404, 'not_found', 'Record not found.')
      if (['PGRST202', '42P01', 'PGRST205', '42703', 'PGRST204'].includes(j?.code)) {
        throw new HttpError(503, 'db_not_migrated', 'The AI database migration has not been applied. Run: npm --prefix backend run migrate')
      }
      if (j?.message && /wait a few seconds/i.test(j.message)) throw new HttpError(429, 'rate_limited', 'Please wait a few seconds before sending another test.', { retryAfter: 20 })
      if (j?.message && /proposal|AM or PM|reminder needs/i.test(j.message)) throw new HttpError(409, 'proposal_invalid', String(j.message).slice(0, 160))
      throw new HttpError(res.status >= 500 ? 503 : 400, 'db_error', 'Database request failed.')
    }
    if (res.status === 204) return null
    const text = await res.text()
    return text ? JSON.parse(text) : null
  }

  // ---- identity / workspace -------------------------------------------------
  async getContext() {
    const uid = uuid(this.userId)
    const [members, profiles, settings] = await Promise.all([
      this.req('GET', `workspace_members?select=workspace_id&user_id=eq.${uid}&limit=1`),
      this.req('GET', `profiles?select=display_name,timezone&id=eq.${uid}&limit=1`),
      this.req('GET', `user_settings?select=ai_enabled,ai_cloud_consent,ai_minimal_context&user_id=eq.${uid}&limit=1`),
    ])
    if (!members?.length) throw new HttpError(403, 'no_workspace', 'No workspace was found for this account.')
    return {
      workspaceId: members[0].workspace_id,
      timezone: profiles?.[0]?.timezone || 'UTC',
      displayName: profiles?.[0]?.display_name || '',
      settings: {
        aiEnabled: settings?.[0]?.ai_enabled ?? true,
        cloudConsent: settings?.[0]?.ai_cloud_consent ?? false,
        minimalContext: settings?.[0]?.ai_minimal_context ?? true,
      },
    }
  }

  // ---- notes ----------------------------------------------------------------
  // ai_excluded notes are filtered here, in the query: they can never reach the prompt.
  #noteBase(ws) {
    return `workspace_id=eq.${uuid(ws)}&ai_excluded=eq.false&deleted_at=is.null&archived_at=is.null`
  }
  searchNotes(ws, words, limit = 8) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    return this.req('GET', `notes?select=id,title,plain_text,updated_at,folder_id,pinned&${this.#noteBase(ws)}&${orIlike(['title', 'plain_text'], w)}&order=updated_at.desc&limit=${Math.min(limit, 20)}`)
  }
  recentNotes(ws, limit = 5) {
    return this.req('GET', `notes?select=id,title,plain_text,updated_at,folder_id,pinned&${this.#noteBase(ws)}&order=updated_at.desc&limit=${Math.min(limit, 20)}`)
  }
  notesSince(ws, sinceIso, limit = 8) {
    return this.req('GET', `notes?select=id,title,plain_text,updated_at,folder_id,pinned&${this.#noteBase(ws)}&updated_at=gte.${iso(sinceIso)}&order=updated_at.desc&limit=${Math.min(limit, 20)}`)
  }
  async getNote(ws, id) {
    const r = await this.req('GET', `notes?select=id,title,plain_text,updated_at,folder_id,ai_excluded,deleted_at&workspace_id=eq.${uuid(ws)}&id=eq.${uuid(id)}&limit=1`)
    return r?.[0] ?? null
  }
  noteBlocks(ws, noteIds, words, limit = 40) {
    if (!noteIds.length) return Promise.resolve([])
    const w = safeWords(words ?? [])
    const filter = w.length ? `&${orIlike(['text'], w)}` : ''
    return this.req('GET', `note_blocks?select=note_id,block_id,position,block_type,text&workspace_id=eq.${uuid(ws)}&note_id=in.${inList(noteIds)}${filter}&order=note_id,position&limit=${limit}`)
  }
  async tagsForNotes(ws, noteIds) {
    if (!noteIds.length) return {}
    const [links, tags] = await Promise.all([
      this.req('GET', `note_tags?select=note_id,tag_id&workspace_id=eq.${uuid(ws)}&note_id=in.${inList(noteIds)}&limit=500`),
      this.req('GET', `tags?select=id,name&workspace_id=eq.${uuid(ws)}&limit=500`),
    ])
    const name = new Map((tags ?? []).map((t) => [t.id, t.name]))
    const out = {}
    for (const l of links ?? []) {
      const n = name.get(l.tag_id)
      if (n) (out[l.note_id] ??= []).push(n)
    }
    return out
  }
  folders(ws) {
    return this.req('GET', `folders?select=id,name,parent_id&workspace_id=eq.${uuid(ws)}&order=name&limit=100`)
  }
  async getTask(ws, id) {
    const r = await this.req('GET', `tasks?select=${TASK_COLS}&workspace_id=eq.${uuid(ws)}&id=eq.${uuid(id)}&limit=1`)
    return r?.[0] ?? null
  }
  noteList(ws) {
    return this.req('GET', `notes?select=id,title,folder_id,updated_at&${this.#noteBase(ws)}&order=updated_at.desc&limit=200`)
  }

  // ---- tasks / events / reminders -------------------------------------------
  #tasks(ws, filter, order, limit) {
    return this.req('GET', `tasks?select=${TASK_COLS}&workspace_id=eq.${uuid(ws)}&${filter}&order=${order}&limit=${Math.min(limit, 60)}`)
  }
  tasksOpen(ws, limit = 25) { return this.#tasks(ws, 'status=neq.completed', 'due_at.asc.nullslast,created_at.desc', limit) }
  tasksOverdue(ws, nowIso, limit = 25) { return this.#tasks(ws, `status=neq.completed&due_at=lt.${iso(nowIso)}`, 'due_at.asc', limit) }
  tasksDueBetween(ws, fromIso, toIso, limit = 40) { return this.#tasks(ws, `status=neq.completed&due_at=gte.${iso(fromIso)}&due_at=lt.${iso(toIso)}`, 'due_at.asc', limit) }
  tasksCompletedSince(ws, sinceIso, limit = 60) { return this.#tasks(ws, `status=eq.completed&completed_at=gte.${iso(sinceIso)}`, 'completed_at.desc', limit) }
  tasksCreatedSince(ws, sinceIso, limit = 300) {
    return this.req('GET', `tasks?select=id,status,due_at,completed_at,created_at&workspace_id=eq.${uuid(ws)}&created_at=gte.${iso(sinceIso)}&limit=${limit}`)
  }
  tasksSearch(ws, words, limit = 15) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    return this.#tasks(ws, orIlike(['title', 'description'], w), 'created_at.desc', limit)
  }
  eventsBetween(ws, fromIso, toIso, limit = 30) {
    return this.req('GET', `calendar_events?select=id,title,description,all_day,start_date,start_time,end_date,end_time,timezone,start_at,end_at&workspace_id=eq.${uuid(ws)}&start_at=lt.${iso(toIso)}&end_at=gt.${iso(fromIso)}&order=start_at.asc&limit=${Math.min(limit, 60)}`)
  }
  eventsSearch(ws, words, limit = 10) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    return this.req('GET', `calendar_events?select=id,title,description,all_day,start_date,start_time,end_date,end_time,timezone,start_at,end_at&workspace_id=eq.${uuid(ws)}&${orIlike(['title', 'description'], w)}&order=start_at.desc&limit=${Math.min(limit, 30)}`)
  }
  // System holidays / festivals (nationwide rows only; read-only, shared by all users, readable by any signed-in user).
  holidaysBetween(fromDate, toDate, limit = 25, { publicOnly = false, noObservance = false } = {}) {
    const cat = publicOnly ? '&category=eq.public_holiday' : noObservance ? '&category=neq.observance' : ''
    return this.req('GET', `calendar_holidays?select=id,holiday_date,name,category,translations,verification_status&state=is.null${cat}&holiday_date=gte.${fromDate}&holiday_date=lt.${toDate}&order=holiday_date.asc&limit=${Math.min(limit, 60)}`)
  }
  holidaysSearch(words, fromDate, toDate, limit = 8) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    return this.req('GET', `calendar_holidays?select=id,holiday_date,name,category,translations,verification_status&state=is.null&holiday_date=gte.${fromDate}&holiday_date=lt.${toDate}&${orIlike(['name'], w)}&order=holiday_date.asc&limit=${Math.min(limit, 20)}`)
  }
  reminders(ws, limit = 25) {
    return this.req('GET', `reminders?select=id,title,schedule_local,timezone,repeat,enabled,next_fire_at,task_id,note_id,event_id&workspace_id=eq.${uuid(ws)}&enabled=eq.true&order=next_fire_at.asc.nullslast&limit=${Math.min(limit, 50)}`)
  }

  /** Titles from the caller's own notes, tasks, events and reminders: the vocabulary used to correct misspellings. */
  async vocabulary(ws) {
    const w = uuid(ws)
    const [n, t, e, r] = await Promise.all([
      this.req('GET', `notes?select=title&${this.#noteBase(ws)}&order=updated_at.desc&limit=300`),
      this.req('GET', `tasks?select=title&workspace_id=eq.${w}&order=created_at.desc&limit=300`),
      this.req('GET', `calendar_events?select=title&workspace_id=eq.${w}&order=start_at.desc&limit=300`),
      this.req('GET', `reminders?select=title&workspace_id=eq.${w}&order=created_at.desc&limit=300`),
    ])
    return [...(n ?? []), ...(t ?? []), ...(e ?? []), ...(r ?? [])].map((x) => x.title)
  }
  remindersSearch(ws, words, limit = 8) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    return this.req('GET', `reminders?select=id,title,schedule_local,timezone,repeat,enabled,next_fire_at&workspace_id=eq.${uuid(ws)}&${orIlike(['title'], w)}&order=schedule_local.desc&limit=${Math.min(limit, 20)}`)
  }

  // ---- conversations & messages (author-only) -------------------------------
  listConversations(limit = 100) {
    return this.req('GET', `ai_conversations?select=id,title,pinned,created_at,updated_at&user_id=eq.${uuid(this.userId)}&order=pinned.desc,updated_at.desc&limit=${limit}`)
  }
  async getConversation(id) {
    const r = await this.req('GET', `ai_conversations?select=id,title,pinned,workspace_id,created_at,updated_at&id=eq.${uuid(id)}&user_id=eq.${uuid(this.userId)}&limit=1`)
    return r?.[0] ?? null
  }
  async createConversation(ws, title) {
    const r = await this.req('POST', 'ai_conversations', { body: { workspace_id: uuid(ws), user_id: uuid(this.userId), title }, prefer: 'return=representation' })
    return r[0]
  }
  async updateConversation(id, patch) {
    const r = await this.req('PATCH', `ai_conversations?id=eq.${uuid(id)}&user_id=eq.${uuid(this.userId)}`, { body: patch, prefer: 'return=representation' })
    return r?.[0] ?? null
  }
  deleteConversation(id) {
    return this.req('DELETE', `ai_conversations?id=eq.${uuid(id)}&user_id=eq.${uuid(this.userId)}`)
  }
  listMessages(conversationId, limit = 200, newestFirst = false) {
    return this.req('GET', `ai_messages?select=id,role,body,scope,scope_note_id,meta,created_at&conversation_id=eq.${uuid(conversationId)}&user_id=eq.${uuid(this.userId)}&order=created_at.${newestFirst ? 'desc' : 'asc'}&limit=${limit}`)
  }
  async insertMessage(row) {
    const r = await this.req('POST', 'ai_messages', { body: { ...row, user_id: uuid(this.userId) }, prefer: 'return=representation' })
    return r[0]
  }
  /** Earlier chats of this user that mention the words (used only for "what did we discuss" style questions). */
  searchMessages(ws, words, excludeConversationId, limit = 6) {
    const w = safeWords(words)
    if (!w.length) return Promise.resolve([])
    const ex = excludeConversationId ? `&conversation_id=neq.${uuid(excludeConversationId)}` : ''
    return this.req('GET', `ai_messages?select=id,role,body,conversation_id,created_at&workspace_id=eq.${uuid(ws)}&user_id=eq.${uuid(this.userId)}&conversation_id=not.is.null${ex}&${orIlike(['body'], w)}&order=created_at.desc&limit=${limit}`)
  }

  // ---- proposals ------------------------------------------------------------
  insertProposals(rows) {
    if (!rows.length) return Promise.resolve([])
    return this.req('POST', 'ai_proposals', { body: rows, prefer: 'return=representation' })
  }
  listProposals(messageIds) {
    if (!messageIds.length) return Promise.resolve([])
    return this.req('GET', `ai_proposals?select=*&message_id=in.${inList(messageIds)}&order=position&limit=200`)
  }
  async getProposal(id) {
    const r = await this.req('GET', `ai_proposals?select=*&id=eq.${uuid(id)}&limit=1`)
    return r?.[0] ?? null
  }
  async getMessage(id) {
    const r = await this.req('GET', `ai_messages?select=id,user_id,workspace_id,conversation_id&id=eq.${uuid(id)}&limit=1`)
    return r?.[0] ?? null
  }
  async patchProposal(id, patch) {
    const r = await this.req('PATCH', `ai_proposals?id=eq.${uuid(id)}&status=eq.pending`, { body: patch, prefer: 'return=representation' })
    return r?.[0] ?? null
  }
  async confirmProposal(id) {
    const r = await this.req('POST', 'rpc/confirm_ai_proposal', { body: { p_proposal: uuid(id) } })
    return Array.isArray(r) ? r[0] : r
  }
  cancelProposal(id) {
    return this.req('POST', 'rpc/cancel_ai_proposal', { body: { p_proposal: uuid(id) } })
  }
  async getCreatedEntity(kind, id) {
    const table = kind === 'task' ? 'tasks' : 'reminders'
    const r = await this.req('GET', `${table}?select=*&id=eq.${uuid(id)}&limit=1`)
    return r?.[0] ?? null
  }
}
