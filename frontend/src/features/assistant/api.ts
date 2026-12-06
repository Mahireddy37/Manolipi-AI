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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    needBase()
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('network', 'Could not reach the assistant service. Is the backend running?')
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
}

export interface ChatHandlers {
  onMeta?: (m: { conversationId: string; userMessageId: string; title: string }) => void
  onDelta: (text: string) => void
  onDone: (d: { conversationId: string; message: Omit<MessageDto, 'proposals'>; proposals: ProposalDto[] }) => void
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
    res = await fetch(`${BASE}/api/ai/chat`, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (e) {
    if (e instanceof ApiError || (e as Error).name === 'AbortError') throw e
    throw new ApiError('network', 'Could not reach the assistant service. Is the backend running?')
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
    const { done, value } = await reader.read()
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
      } else if (ev === 'error') throw new ApiError(j.code, j.message)
    }
  }
  if (!finished) throw new ApiError('interrupted', 'The answer was interrupted. Please try again.')
}
