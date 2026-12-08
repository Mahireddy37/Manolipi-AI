// Client for the Minflow AI backend. The browser only ever holds the user's Supabase session token; the LLM key and
// provider live on the backend. Every request carries that token, and the backend derives the user from it.
import { supabase } from '../../lib/supabase'

// localhost is a development default only; a production build without VITE_API_BASE_URL must fail clearly, never call the visitor's own machine.
const BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')).replace(/\/+$/, '')
const needBase = () => { if (!BASE) throw new ApiError('not_configured', 'The assistant service is not configured for this site.', 503) }

export interface Source {
  ref: string
  kind: 'note' | 'task' | 'event' | 'reminder' | 'holiday' | 'guide' | 'chat' | 'context'
  title: string
  snippet: string
  noteId?: string | null
  blockId?: string | null
  id?: string
  startDate?: string
  conversationId?: string
}
export interface ProposalDto {
  id: string
  messageId: string
  intent: 'create_task' | 'create_reminder'
  title: string
  date: string | null
  time: string | null
  needsMeridiem: boolean
  repeat: 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'
  priority: 'low' | 'medium' | 'high'
  timezone: string
  status: 'pending' | 'confirmed' | 'cancelled'
  createdTaskId: string | null
  createdReminderId: string | null
}
export interface MessageDto {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  sources: Source[]
  proposals: ProposalDto[]
}
export interface ConversationDto {
  id: string
  title: string
  pinned: boolean
  updatedAt: string
}
export interface UiContext {
  page?: string
  noteId?: string
  folderId?: string
  taskId?: string
  calendarView?: string
  calendarDate?: string
  filters?: string
  selectedText?: string
  editorDraft?: string
}

export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 0) {
    super(message)
  }
}

async function token(): Promise<string> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } }
  if (!data.session) throw new ApiError('unauthenticated', 'Sign in with your account to use the assistant.', 401)
  return data.session.access_token
}

// ---- reaching the backend ----
// The backend runs on a free tier that sleeps when idle: the first request can hang for up to a minute, or fail before any response
// (the host's wake-up page carries no CORS headers, so the browser reports a bare TypeError). Both are waiting, not errors.
const CONNECT_MS = 100_000 // headers must arrive within this
const WAKE_MS = 75_000 // how long to keep checking whether the backend is up before giving up
const IDLE_MS = 60_000 // a stream that goes silent this long is treated as interrupted
// Wake-up ping: an ordinary API route that answers 401 without a token. Privacy extensions and ad blockers commonly block
// URLs named like /health, which would make a sleeping backend look permanently down.
const PING = `${BASE}/api/ai/conversations`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const withDeadline = (a: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } => {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), ms)
  const onAbort = () => ctl.abort(a?.reason)
  if (a) { if (a.aborted) onAbort(); else a.addEventListener('abort', onAbort, { once: true }) }
  return { signal: ctl.signal, done: () => { clearTimeout(timer); a?.removeEventListener('abort', onAbort) } }
}

/** Fire-and-forget request that wakes a sleeping backend while the user is still typing. Never throws. */
export function warmBackend(): void {
  if (!BASE) return
  void fetch(PING, { cache: 'no-store' }).catch(() => undefined)
}

async function waitUntilAwake(signal?: AbortSignal): Promise<boolean> {
  const until = Date.now() + WAKE_MS
  while (Date.now() < until && !signal?.aborted) {
    const t = withDeadline(signal, 8000)
    try {
      const r = await fetch(PING, { cache: 'no-store', signal: t.signal })
      if (r.status < 500) return true // any real answer (here 401, as no token is sent) means the app is up
    } catch { /* still starting */ } finally { t.done() }
    await sleep(3000)
  }
  return false
}

/**
 * fetch with a deadline. If the backend is unreachable or answers 502/503/504 (the platform's "starting up" responses; the app
 * itself never ran, so repeating the request cannot duplicate anything), tell the caller it is waking, wait until it answers, retry once.
 */
async function reach(url: string, init: RequestInit, signal: AbortSignal | undefined, onWaking?: () => void): Promise<Response> {
  const attempt = async () => {
    const t = withDeadline(signal, CONNECT_MS)
    try { return await fetch(url, { ...init, signal: t.signal }) } finally { t.done() }
  }
  const stopped = (e: unknown) => (e as Error).name === 'AbortError' && !!signal?.aborted
  try {
    const res = await attempt()
    if (![502, 503, 504].includes(res.status)) return res
  } catch (e) {
    if (stopped(e)) throw e
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('offline', 'You are offline. Reconnect and try again.')
  }
  onWaking?.()
  if (!(await waitUntilAwake(signal))) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    throw new ApiError('network', 'The assistant service did not wake up in time. Please try again in a minute.')
  }
  try { return await attempt() } catch (e) {
    if (stopped(e)) throw e
    throw new ApiError('network', 'Could not reach the assistant service. Please try again.')
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    needBase()
    res = await reach(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }, undefined)
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('network', 'Could not reach the assistant service. Please try again.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`, res.status)
  return data as T
}

export const api = {
  conversations: () => request<{ conversations: ConversationDto[] }>('GET', '/api/ai/conversations').then((r) => r.conversations),
  load: (id: string) => request<{ conversation: ConversationDto; messages: MessageDto[] }>('GET', `/api/ai/conversations/${id}`),
  rename: (id: string, title: string) => request('PATCH', `/api/ai/conversations/${id}`, { title }),
  pin: (id: string, pinned: boolean) => request('PATCH', `/api/ai/conversations/${id}`, { pinned }),
  remove: (id: string) => request('DELETE', `/api/ai/conversations/${id}`),
  editProposal: (id: string, patch: Record<string, unknown>) => request<{ proposal: ProposalDto }>('PATCH', `/api/ai/proposals/${id}`, patch).then((r) => r.proposal),
  confirmProposal: (id: string) =>
    request<{ proposal: ProposalDto; kind: 'task' | 'reminder'; entity: Record<string, unknown>; alreadyConfirmed: boolean }>('POST', `/api/ai/proposals/${id}/confirm`),
  cancelProposal: (id: string) => request<{ proposal: ProposalDto }>('POST', `/api/ai/proposals/${id}/cancel`).then((r) => r.proposal),
  /** Creates a test notification for the signed-in user and pushes it to their devices at once (if the server can push). */
  testNotification: () => request<{ id: string; push: 'accepted' | 'no_subscription' | 'retrying' | 'failed' | 'queued' }>('POST', '/api/notifications/test', {}),
}

export interface ChatHandlers {
  onMeta?: (m: { conversationId: string; userMessageId: string; title: string }) => void
  onDelta: (text: string) => void
  onDone: (d: { conversationId: string; message: Omit<MessageDto, 'proposals'>; proposals: ProposalDto[] }) => void
  /** The backend is starting up (free-tier cold start); the request is retried automatically. */
  onWaking?: () => void
}

/** Streams one assistant turn (SSE over fetch so the Authorization header can be sent). Resolves when the stream ends. */
export async function streamChat(
  body: { message: string; conversationId?: string | null; scope: { kind: string; noteId?: string | null }; context: UiContext },
  h: ChatHandlers,
  signal: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    needBase()
    res = await reach(`${BASE}/api/ai/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, signal, h.onWaking)
  } catch (e) {
    if (e instanceof ApiError || (e as Error).name === 'AbortError') throw e
    throw new ApiError('network', 'Could not reach the assistant service. Please try again.')
  }
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => null)
    throw new ApiError(d?.error?.code ?? 'error', d?.error?.message ?? `Request failed (${res.status})`, res.status)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let finished = false
  for (;;) {
    // a silent stream must not leave the chat busy for ever
    let idle: ReturnType<typeof setTimeout> | undefined
    const next = await Promise.race([reader.read(), new Promise<'idle'>((r) => { idle = setTimeout(() => r('idle'), IDLE_MS) })]).finally(() => clearTimeout(idle))
    if (next === 'idle') { void reader.cancel().catch(() => undefined); throw new ApiError('timeout', 'The assistant took too long to answer. Please try again.') }
    const { done, value } = next
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const ev = /^event: (.+)$/m.exec(block)?.[1]
      const data = /^data: (.+)$/m.exec(block)?.[1]
      if (!ev || !data) continue
      const j = JSON.parse(data)
      if (ev === 'meta') h.onMeta?.(j)
      else if (ev === 'delta') h.onDelta(j.text)
      else if (ev === 'done') {
        finished = true
        h.onDone(j)
      } else if (ev === 'error') throw new ApiError(j.code, j.detail ? `${j.message} [${j.detail}]` : j.message) // detail = short reason code, e.g. http_400_INVALID_ARGUMENT
    }
  }
  if (!finished) throw new ApiError('interrupted', 'The answer was interrupted. Please try again.')
}
