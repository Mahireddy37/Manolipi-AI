// Orchestrates one assistant turn: validate -> authorise -> persist question -> retrieve -> LLM (streamed) ->
// validate the answer -> persist answer + proposals. Also the confirmation-gated proposal endpoints.
import { HttpError } from './auth.js'
import { DATE_RE, UUID_RE } from './db.js'
import { LLMError, llmUserMessage } from './llm.js'
import { OFF_TOPIC, buildUserTurn, fullSystem } from './prompt.js'
import { detectIntent, retrieve } from './retrieval.js'
import { clockIn, todayIn, weekdayIn } from './time.js'
import { understandQuery } from './semantic.js'
import { clean, oneLine } from './sanitize.js'
import { ProposalFilter, leakCheck, parseProposals, splitProposals, validDate, validTime, validateCitations } from './validate.js'

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
const optUuid = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : null)

/**
 * Whitelist-validates the frontend context. Unknown keys (including anything that looks like a user id, role or
 * permission) are dropped. Ids are only ever *looked up under the caller's own RLS session*, never trusted.
 */
export function parseUiContext(raw, limits) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const page = typeof c.page === 'string' && /^\/[\w\-/]{0,60}$/.test(c.page) ? c.page : ''
  const view = ['month', 'week', 'day'].includes(c.calendarView) ? c.calendarView : ''
  return {
    page,
    noteId: optUuid(c.noteId),
    folderId: optUuid(c.folderId),
    taskId: optUuid(c.taskId),
    calendarView: view,
    calendarDate: typeof c.calendarDate === 'string' && DATE_RE.test(c.calendarDate) ? c.calendarDate : '',
    filters: oneLine(str(c.filters, 200), 200),
    selectedText: str(c.selectedText, 1500).trim(),
    editorDraft: str(c.editorDraft, Math.min(5000, limits.maxContextChars / 2)).trim(),
  }
}

export function parseScope(raw) {
  const kind = ['workspace', 'note', 'tasks'].includes(raw?.kind) ? raw.kind : 'workspace'
  return { kind, noteId: kind === 'note' ? optUuid(raw?.noteId) : null }
}

export function validateChatBody(body, limits) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'bad_request', 'Invalid request.')
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) throw new HttpError(400, 'bad_request', 'Type a message first.')
  if (message.length > limits.maxMessageChars) throw new HttpError(400, 'message_too_long', `Messages are limited to ${limits.maxMessageChars} characters.`)
  if (body.conversationId != null && !optUuid(body.conversationId)) throw new HttpError(400, 'bad_request', 'Invalid conversation.')
  return { message, conversationId: optUuid(body.conversationId), scope: parseScope(body.scope), uiContext: parseUiContext(body.context, limits) }
}

const titleFrom = (m) => oneLine(m, 60).replace(/^[^\p{L}\p{N}]+/u, '') || 'New chat'

function toDto(p) {
  return {
    id: p.id, messageId: p.message_id, intent: p.intent, title: p.title, date: p.proposed_date, time: p.proposed_time ? String(p.proposed_time).slice(0, 5) : null,
    needsMeridiem: p.needs_meridiem, repeat: p.repeat, priority: p.priority, timezone: p.timezone, status: p.status,
    createdTaskId: p.created_task_id ?? null, createdReminderId: p.created_reminder_id ?? null,
  }
}

export async function ensureAllowed(db) {
  const ctx = await db.getContext()
  if (!ctx.settings.aiEnabled) throw new HttpError(403, 'ai_disabled', 'The AI assistant is turned off in Settings → AI privacy.')
  if (!ctx.settings.cloudConsent) throw new HttpError(403, 'consent_required', 'Allow the AI provider to process the workspace content you ask about before using the assistant.')
  return ctx
}

/** True when retrieval found no reminder/task/event/holiday/guide record and no note sentence that matched (a note found only by its title or opening text does not count). */
const needsRewrite = (r) => !r.sources.some((s) => (s.kind === 'note' ? !!s.blockId : s.kind !== 'context'))
/** Short or pronoun-led messages ("and when is it?", "what about the second one") depend on the earlier turns. */
export const looksLikeFollowUp = (m) => m.trim().split(/\s+/).length <= 4 || /^(and|also|so|then|what about|how about|why|but)\b/i.test(m.trim()) || /\b(it|that|this|those|them|they|there|one|ones|he|she|previous|earlier|same)\b/i.test(m)

const hasWorkspaceSignal = (m) => { const i = detectIntent(m); return !!(i.tasks || i.calendar || i.reminders || i.holidays || i.deadlines || i.overdue || i.proposeWrite || i.summarize || i.notesWindow || i.productivity || i.help || i.structure || i.history || i.slots) }

function toLlmMessages(history, turn) {
  const msgs = []
  for (const m of history) {
    const content = m.body.replace(/\s?\[\d+\]/g, '').slice(0, 1500)
    if (!content.trim()) continue
    const last = msgs.at(-1)
    if (last && last.role === m.role) last.content += `\n${content}`
    else msgs.push({ role: m.role, content })
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift()
  while (msgs.length && msgs.at(-1).role === 'user') msgs.pop() // the new turn is user; keep strict alternation
  msgs.push({ role: 'user', content: turn })
  return msgs
}

/**
 * @param emit (event, data) => void   SSE writer
 */
const PROVIDER_COOLDOWN_MS = 30_000
const PROVIDER_BUSY = new WeakMap() // streamLLM function (one per running app) -> time until which the provider is treated as rate-limited

/** Keys and bearer tokens never belong in a log line, whatever the provider echoes back. */
const redact = (s) => String(s ?? '').replace(/AIza[\w-]{20,}/g, '<key>').replace(/Bearer\s+\S+/gi, 'Bearer <token>').replace(/([?&]key=)[^&\s]+/gi, '$1<key>').replace(/\bsk-[\w-]{10,}/g, '<key>').slice(0, 300)

export async function runChat({ cfg, db, body, emit, signal, streamLLM, now = Date.now() }) {
  const input = validateChatBody(body, cfg.limits)
  const ctx = await ensureAllowed(db)
  const ws = ctx.workspaceId
  // A note id from the client is only used if it is a note the caller can actually see (RLS-scoped lookup).
  if (input.scope.noteId) {
    const n = await db.getNote(ws, input.scope.noteId).catch(() => null)
    if (!n) input.scope = { kind: 'workspace', noteId: null }
  }

  let conv = null
  if (input.conversationId) {
    conv = await db.getConversation(input.conversationId)
    if (!conv) throw new HttpError(404, 'not_found', 'That conversation was not found.')
  } else conv = await db.createConversation(ws, titleFrom(input.message))

  const priorDesc = cfg.limits.historyMessages ? await db.listMessages(conv.id, cfg.limits.historyMessages, true) : []
  // A failed turn leaves its question saved without an answer. When the user retries the same question, do not show it to the model twice.
  const history = [...priorDesc].reverse().filter((m, i, a) => !(m.role === 'user' && ((a[i + 1]?.role === 'user' && a[i + 1].body === m.body) || (i === a.length - 1 && m.body === input.message))))
  const scopeNote = input.scope.noteId
  const userMsg = await db.insertMessage({ workspace_id: ws, conversation_id: conv.id, role: 'user', body: input.message, scope: input.scope.kind, scope_note_id: scopeNote })
  emit('meta', { conversationId: conv.id, userMessageId: userMsg.id, title: conv.title })

  // Resolve display names for the UI context from the caller's own rows (never from the client).
  const ui = { ...input.uiContext }
  if (ui.taskId) { const t = await db.getTask(ws, ui.taskId).catch(() => null); if (t) ui.taskTitle = oneLine(t.title, 120) }
  if (ui.folderId) { const f = (await db.folders(ws).catch(() => [])).find((x) => x.id === ui.folderId); if (f) ui.folderName = oneLine(f.name, 80) }
  if (ui.noteId) { const n = await db.getNote(ws, ui.noteId).catch(() => null); if (n && !n.ai_excluded && !n.deleted_at) ui.noteTitle = oneLine(n.title || 'Untitled', 120) }

  // Retrieve first (keywords + spelling correction against the user's own titles). Only when that finds nothing solid, or the message
  // is a follow-up that depends on earlier turns, spend one short LLM call to rewrite the question (synonyms, context) and retrieve again.
  // This keeps free-tier request usage at one call per question in the common case.
  const retrieveWith = (understood) => retrieve({ db, ctx, question: input.message, scope: input.scope, uiContext: ui, conversationId: conv.id, understood, nowMs: now, budget: cfg.limits.maxContextChars })
  const guarded = async function* (c, req, o) {
    try { yield* streamLLM(c, req, o) } catch (e) { if (e instanceof LLMError && e.code === 'llm_rate_limited') PROVIDER_BUSY.set(streamLLM, Date.now() + PROVIDER_COOLDOWN_MS); throw e }
  }
  // Very short messages with no obvious workspace keyword ("helo", "thnks", "wht is time") are triaged first by the LLM, by meaning:
  // greetings, thanks and time/date questions are answered without any workspace lookup; a short workspace question reuses the same
  // understanding for retrieval. Everything else keeps the one-call path.
  let early = null
  let triaged = false // true once the triage call has run, even if it returned nothing: then no second rewrite call
  if (cfg.limits.understand && input.message.trim().split(/\s+/).length <= 4 && !hasWorkspaceSignal(input.message) && (PROVIDER_BUSY.get(streamLLM) ?? 0) <= Date.now()) {
    early = await understandQuery({ cfg, streamLLM: guarded, question: input.message, history, signal })
    triaged = true
  }
  let r
  if (early && early.intent !== 'workspace') {
    const tz = ctx.timezone
    r = {
      text: '', sources: [], notices: [], failed: [], intent: {},
      facts: [
        `Today is ${weekdayIn(tz, now)}, ${todayIn(tz, now)}; the current local time is ${clockIn(tz, now)} (time zone ${tz}).`,
        "This message is conversational or asks only for the current date/time, so no workspace lookup was done. Do not say anything about the user's records.",
      ],
    }
  } else r = await retrieveWith(early)
  // Nothing could be read from the workspace: say so. Answering would otherwise read as "you have no records", which would be false.
  if (r.failed.length && !r.sources.length) throw new HttpError(503, 'workspace_unavailable', "I couldn't load your workspace data just now, so I can't answer reliably. Please try again in a moment.")
  // Free-tier providers rate-limit per minute. After one 429, skip the optional rewrite call for a short while so the answer call
  // (the one the user is waiting for) gets the remaining quota.
  const providerBusy = (PROVIDER_BUSY.get(streamLLM) ?? 0) > Date.now()
  if (!triaged && cfg.limits.understand && !providerBusy && (needsRewrite(r) || (history.length > 0 && looksLikeFollowUp(input.message)))) {
    const understood = await understandQuery({ cfg, streamLLM: guarded, question: input.message, history, signal })
    if (understood) {
      const again = await retrieveWith(understood)
      if (again.failed.length && !again.sources.length && !r.failed.length) throw new HttpError(503, 'workspace_unavailable', "I couldn't load your workspace data just now, so I can't answer reliably. Please try again in a moment.")
      r = again
    }
  }
  emit('status', { phase: 'retrieved', records: r.sources.length })

  const turn = buildUserTurn({ contextText: r.text, facts: r.facts, notices: r.notices, uiContext: ui, question: clean(input.message, cfg.limits.maxMessageChars) })
  const filter = new ProposalFilter()
  let streamed = ''
  try {
    for await (const chunk of guarded(cfg, { system: fullSystem(), messages: toLlmMessages(history, turn) }, { signal })) {
      const out = filter.push(chunk)
      if (out) { streamed += out; emit('delta', { text: out }) }
    }
    const tail = filter.flush()
    if (tail) { streamed += tail; emit('delta', { text: tail }) }
  } catch (e) {
    if (signal?.aborted) return
    const code = e instanceof LLMError ? e.code : 'llm_unavailable'
    if (cfg.appEnv !== 'test') console.error(`[llm] ${code}: ${redact(e?.message)} (model ${cfg.llm.model})`) // the cause for the operator; the user sees only the safe message
    emit('error', { code, message: llmUserMessage(code), detail: e instanceof LLMError ? e.detail : undefined, conversationId: conv.id, userMessageId: userMsg.id })
    return
  }

  let { text, json } = splitProposals(filter.raw)
  if (!text.trim() && !json) { if (cfg.appEnv !== 'test') console.error(`[llm] llm_bad_response: answer had no visible text after removing proposals (model ${cfg.llm.model})`); emit('error', { code: 'llm_bad_response', message: llmUserMessage('llm_bad_response'), detail: 'no_visible_text', conversationId: conv.id, userMessageId: userMsg.id }); return }
  let leaked = false
  if (leakCheck(filter.raw, cfg)) { text = OFF_TOPIC; json = null; leaked = true }
  const checked = validateCitations(text, r.sources)
  const proposals = leaked ? [] : parseProposals(json, { timezone: ctx.timezone, noteId: ui.noteTitle ? ui.noteId : null })
  const finalText = checked.text || (proposals.length ? 'Here is what I would create. Review it, then confirm.' : OFF_TOPIC)

  const asst = await db.insertMessage({
    workspace_id: ws, conversation_id: conv.id, role: 'assistant', body: finalText, scope: input.scope.kind, scope_note_id: scopeNote,
    meta: { sources: checked.sources, model: cfg.llm.model, records: r.sources.length },
  })
  const rows = await db.insertProposals(proposals.map((p, i) => ({ ...p, workspace_id: ws, message_id: asst.id, position: i })))
  await db.updateConversation(conv.id, { updated_at: new Date().toISOString() }).catch(() => {})
  emit('done', {
    conversationId: conv.id,
    userMessageId: userMsg.id,
    message: { id: asst.id, role: 'assistant', text: finalText, createdAt: asst.created_at, sources: checked.sources },
    proposals: (rows ?? []).map(toDto),
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Conversations
export async function loadConversation(db, id) {
  const conv = await db.getConversation(id)
  if (!conv) throw new HttpError(404, 'not_found', 'That conversation was not found.')
  const msgs = await db.listMessages(conv.id, 300)
  const props = await db.listProposals(msgs.filter((m) => m.role === 'assistant').map((m) => m.id))
  const byMsg = new Map()
  for (const p of props ?? []) (byMsg.get(p.message_id) ?? byMsg.set(p.message_id, []).get(p.message_id)).push(toDto(p))
  return {
    conversation: { id: conv.id, title: conv.title, pinned: conv.pinned, updatedAt: conv.updated_at },
    messages: msgs.map((m) => ({ id: m.id, role: m.role, text: m.body, createdAt: m.created_at, sources: m.meta?.sources ?? [], proposals: byMsg.get(m.id) ?? [] })),
  }
}

export async function patchConversation(db, id, body) {
  const patch = {}
  if (body?.title !== undefined) {
    const t = typeof body.title === 'string' ? oneLine(body.title, 120).trim() : ''
    if (!t) throw new HttpError(400, 'bad_request', 'The title cannot be empty.')
    patch.title = t
  }
  if (body?.pinned !== undefined) patch.pinned = body.pinned === true
  if (!Object.keys(patch).length) throw new HttpError(400, 'bad_request', 'Nothing to update.')
  const c = await db.updateConversation(id, patch)
  if (!c) throw new HttpError(404, 'not_found', 'That conversation was not found.')
  return { id: c.id, title: c.title, pinned: c.pinned, updatedAt: c.updated_at }
}

// ---------------------------------------------------------------------------------------------------------------
// Proposals: the ONLY write path of the assistant. Nothing is written to tasks/reminders until confirm.
async function ownProposal(db, userId, id) {
  const p = await db.getProposal(id)
  if (!p) throw new HttpError(404, 'not_found', 'Proposal not found.')
  const m = await db.getMessage(p.message_id)
  if (!m || m.user_id !== userId) throw new HttpError(404, 'not_found', 'Proposal not found.')
  return p
}

export async function editProposal(db, userId, id, body) {
  const p = await ownProposal(db, userId, id)
  if (p.status !== 'pending') throw new HttpError(409, 'proposal_closed', `This proposal is already ${p.status}.`)
  const patch = {}
  if (body.title !== undefined) {
    const t = typeof body.title === 'string' ? oneLine(body.title, 200).trim() : ''
    if (!t) throw new HttpError(400, 'bad_request', 'The title cannot be empty.')
    patch.title = t
  }
  if (body.date !== undefined) {
    if (body.date !== null && !validDate(body.date)) throw new HttpError(400, 'bad_request', 'Invalid date.')
    patch.proposed_date = body.date
    if (body.date === null && p.intent === 'create_task') patch.proposed_time = null
  }
  if (body.time !== undefined) {
    if (body.time !== null && !validTime(body.time)) throw new HttpError(400, 'bad_request', 'Invalid time.')
    patch.proposed_time = body.time
    patch.needs_meridiem = false
  }
  if (body.meridiem !== undefined) {
    if (!['am', 'pm'].includes(body.meridiem) || !p.proposed_time) throw new HttpError(400, 'bad_request', 'Invalid AM/PM choice.')
    const [h, m] = String(p.proposed_time).split(':')
    patch.proposed_time = `${String(((+h % 12) + (body.meridiem === 'pm' ? 12 : 0)) % 24).padStart(2, '0')}:${m}`
    patch.needs_meridiem = false
  }
  if (body.repeat !== undefined) {
    if (!['none', 'daily', 'weekdays', 'weekly', 'monthly'].includes(body.repeat)) throw new HttpError(400, 'bad_request', 'Invalid repeat rule.')
    patch.repeat = p.intent === 'create_reminder' ? body.repeat : 'none'
  }
  if (body.priority !== undefined) {
    if (!['low', 'medium', 'high'].includes(body.priority)) throw new HttpError(400, 'bad_request', 'Invalid priority.')
    patch.priority = body.priority
  }
  if (!Object.keys(patch).length) return toDto(p)
  const next = await db.patchProposal(id, patch)
  if (!next) throw new HttpError(409, 'proposal_closed', 'This proposal is no longer pending.')
  return toDto(next)
}

export async function confirmProposal(db, userId, id) {
  const p = await ownProposal(db, userId, id)
  if (p.status === 'cancelled') throw new HttpError(409, 'proposal_closed', 'This proposal was cancelled.')
  if (p.status === 'pending') {
    if (p.needs_meridiem) throw new HttpError(409, 'proposal_invalid', 'Choose AM or PM before confirming.')
    if (p.intent === 'create_reminder' && (!p.proposed_date || !p.proposed_time)) throw new HttpError(409, 'proposal_invalid', 'A reminder needs a date and a time.')
  }
  const res = await db.confirmProposal(id) // existing SQL function: row-locked, idempotent, runs under the user's RLS
  const taskId = res?.task_id ?? p.created_task_id
  const remId = res?.reminder_id ?? p.created_reminder_id
  const kind = taskId ? 'task' : 'reminder'
  const entity = await db.getCreatedEntity(kind, taskId || remId)
  const after = await db.getProposal(id)
  return { proposal: toDto(after ?? { ...p, status: 'confirmed' }), kind, entity, alreadyConfirmed: !!res?.already_confirmed }
}

export async function cancelProposal(db, userId, id) {
  const p = await ownProposal(db, userId, id)
  if (p.status === 'confirmed') throw new HttpError(409, 'proposal_closed', 'This proposal was already confirmed.')
  if (p.status === 'pending') await db.cancelProposal(id)
  const after = await db.getProposal(id)
  return toDto(after ?? { ...p, status: 'cancelled' })
}
