import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { PanelRightClose, PanelRightOpen, History, SquarePen, ArrowUp, Check, ChevronDown, FileText, Mic, Plus, Quote, Sparkles, Square, X } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Menu } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/Toast'
import { useSession, useWorkspace } from '../../data/hooks'
import { updateSettings } from '../../data/repository'
import { clearRecentSelection, getPageContext, getRecentSelection } from '../../lib/assistantContext'
import { toDbId } from '../../lib/dbIds'
import { authConfigured } from '../../lib/supabase'
import { flushSync, useHydration, useSyncStatus } from '../../lib/workspaceSync'
import { api, ApiError, streamChat, warmBackend, type ConversationDto, type MessageDto, type ProposalDto, type UiContext } from './api'
import { HistoryPanel } from './HistoryPanel'
import { MessageView } from './MessageView'

export function AssistantPage() {
  const ws = useWorkspace()
  const session = useSession()
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const sync = useSyncStatus()
  const toast = useToast()
  const location = useLocation()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [scopeKey, setScopeKey] = useState<'workspace' | 'note' | 'tasks'>('workspace')
  const [noteId, setNoteId] = useState(ws.notes.find((n) => !n.deletedAt)?.id ?? '')
  const [convs, setConvs] = useState<ConversationDto[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<MessageDto[]>([])
  const [busy, setBusy] = useState(false)
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const [error, setError] = useState<{ code: string; message: string; retry: string } | null>(null)
  const [includeDraft, setIncludeDraft] = useState(false)
  const [useSelection, setUseSelection] = useState(false)
  const [selection, setSelection] = useState<string | null>(getRecentSelection())
  const [showHistory, setShowHistory] = useState(false)
  const [panelOpen, setPanelOpen] = useState(() => { try { return localStorage.getItem('mindflow.assistant.panel') === '1' } catch { return false } })
  const setPanel = (v: boolean) => { setPanelOpen(v); try { localStorage.setItem('mindflow.assistant.panel', v ? '1' : '0') } catch { /* ignore */ } }
  const abort = useRef<AbortController | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const rec = useRef<{ stop: () => void } | null>(null)
  const [plusOpen, setPlusOpen] = useState(false)
  const [listening, setListening] = useState(false)
  const consumed = useRef(false)
  const page = getPageContext()

  const live = !!session && !session.demo && authConfigured
  const disabled = !ws.settings.aiEnabled || !live
  const needsConsent = ws.settings.aiEnabled && !ws.settings.aiCloudConsent
  const pageNote = page?.noteId ? ws.notes.find((n) => n.id === page.noteId && !n.deletedAt) : undefined

  useEffect(() => { if (live) warmBackend() }, [live]) // wake a sleeping free-tier backend while the user is still typing

  const refreshList = useCallback(async () => {
    if (!live) return
    try { setConvs(await api.conversations()) } catch (e) { if (e instanceof ApiError && e.code === 'db_not_migrated') setError({ code: e.code, message: e.message, retry: '' }) }
  }, [live])

  useEffect(() => { void refreshList() }, [refreshList])
  useEffect(() => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }, [messages, error])
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [text])
  useEffect(() => {
    if (!showHistory && !plusOpen) return
    const onDown = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-popover]')) { setShowHistory(false); setPlusOpen(false) } }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setShowHistory(false); setPlusOpen(false) } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [showHistory, plusOpen])
  useEffect(() => { setSelection(getRecentSelection()) }, [])

  const open = async (id: string) => {
    if (busy) return
    setError(null)
    try {
      const r = await api.load(id)
      setActiveId(id)
      setMessages(r.messages)
    } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not open that conversation', 'error') }
  }
  const startNew = () => { if (busy) return; setActiveId(null); setMessages([]); setError(null) }

  const buildContext = async (): Promise<UiContext> => {
    const c: UiContext = {}
    if (page) {
      c.page = page.path
      if (page.noteId) c.noteId = await toDbId(page.noteId)
      if (page.folderId) c.folderId = await toDbId(page.folderId)
      if (page.taskId) c.taskId = await toDbId(page.taskId)
      if (page.calendarView) { c.calendarView = page.calendarView; if (page.calendarDate) c.calendarDate = page.calendarDate }
      if (page.filters) c.filters = page.filters
    }
    if (useSelection && selection) c.selectedText = selection
    if (includeDraft && pageNote) c.editorDraft = `${pageNote.title}\n${pageNote.plainText}`.slice(0, 5000)
    return c
  }

  const send = async (prompt: string, opts: { regenerate?: boolean } = {}) => {
    const p = prompt.trim()
    if (!p || busy || disabled) return
    if (needsConsent) return
    setBusy(true)
    setError(null)
    setText('')
    const userMsg: MessageDto = { id: `tmp-u-${Date.now()}`, role: 'user', text: p, createdAt: new Date().toISOString(), sources: [], proposals: [] }
    const asstId = `tmp-a-${Date.now()}`
    setMessages((m) => [...m, ...(opts.regenerate ? [] : [userMsg]), { id: asstId, role: 'assistant', text: '', createdAt: userMsg.createdAt, sources: [], proposals: [] }])
    setStreamingId(asstId)
    const ac = new AbortController()
    abort.current = ac
    try {
      // the backend reads from the database: make sure it matches what is on screen, but never let a slow sync block the question
      const synced = await Promise.race([flushSync(), new Promise<boolean>((r) => setTimeout(() => r(false), 12_000))])
      if (!synced) toast('Workspace sync is failing, so answers may not include your latest changes.', 'error')
      const scope = scopeKey === 'note' && noteId ? { kind: 'note', noteId: await toDbId(noteId) } : { kind: scopeKey }
      const context = await buildContext()
      let convId = activeId
      await streamChat({ message: p, conversationId: activeId, scope, context }, {
        onWaking: () => toast('Waking up the assistant service. The first answer after a quiet period can take up to a minute.'),
        onMeta: (meta) => { convId = meta.conversationId; setActiveId(meta.conversationId) },
        onDelta: (t) => setMessages((m) => m.map((x) => (x.id === asstId ? { ...x, text: x.text + t } : x))),
        onDone: (d) => {
          convId = d.conversationId
          setMessages((m) => m.map((x) => (x.id === asstId ? { ...d.message, proposals: d.proposals } : x)))
        },
      }, ac.signal)
      if (useSelection && selection) { clearRecentSelection(); setSelection(null) }
      await refreshList()
      if (convId) setActiveId(convId)
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== asstId))
      if ((e as Error).name === 'AbortError') toast('Stopped')
      else {
        const err = e instanceof ApiError ? e : new ApiError('error', 'Something went wrong. Try again.')
        setError({ code: err.code, message: err.message, retry: p })
        if (err.code === 'unauthenticated') navigate('/login')
      }
      void refreshList()
    } finally {
      setBusy(false)
      setStreamingId(null)
      abort.current = null
    }
  }

  // Quick capture on the dashboard hands its text over via router state.
  useEffect(() => {
    const prompt = (location.state as { prompt?: string } | null)?.prompt
    if (prompt && !consumed.current && live && !needsConsent) {
      consumed.current = true
      void send(prompt)
      navigate('/assistant', { replace: true, state: null })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, live, needsConsent])

  const patchProposal = (messageId: string, p: ProposalDto) => setMessages((m) => m.map((x) => (x.id === messageId ? { ...x, proposals: x.proposals.map((y) => (y.id === p.id ? p : y)) } : x)))
  const scopeNotes = useMemo(() => ws.notes.filter((n) => !n.deletedAt), [ws.notes])


  const activeTitle = convs.find((c) => c.id === activeId)?.title
  const blocked = disabled || needsConsent
  // The account's saved settings replace the browser copy when the workspace finishes loading, so a consent given before
  // that would be overwritten. Offer the button once the saved settings are in (or loading failed and the browser copy stands).
  const hydration = useHydration()
  const settingsLoaded = hydration === 'ready' || hydration === 'error'
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id
  const scopeLabel = scopeKey === 'workspace' ? 'Entire workspace' : scopeKey === 'tasks' ? 'Tasks & calendar' : 'Selected note'
  const w = (typeof window !== 'undefined' ? window : {}) as unknown as Record<string, unknown>
  const SR = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => SpeechRec) | undefined

  const toggleMic = () => {
    if (!SR) return
    if (listening) { rec.current?.stop(); return }
    const r = new SR()
    r.lang = navigator.language || 'en-US'
    r.interimResults = false
    r.onresult = (e) => { const t = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim(); if (t) setText((v) => (v ? `${v} ${t}` : t).slice(0, 4000)) }
    r.onend = () => { setListening(false); rec.current = null }
    r.onerror = (e) => {
      setListening(false); rec.current = null
      const c = e?.error
      if (c === 'no-speech' || c === 'aborted') return
      toast(c === 'not-allowed' || c === 'service-not-allowed' ? 'Microphone access is blocked. Allow it in the browser’s site settings (lock icon in the address bar) and in Windows privacy settings, then try again.' : c === 'audio-capture' ? 'No microphone was found.' : c === 'network' ? 'Voice input needs an internet connection.' : 'Voice input failed. Try again.', 'error')
    }
    rec.current = r
    setListening(true)
    r.start()
  }
  useEffect(() => () => rec.current?.stop(), [])

  const attach = async (f?: File) => {
    if (!f) return
    if (f.size > 200_000 || !/^(text\/|application\/json)/.test(f.type || 'text/plain')) { toast('Attach a small text file (txt, md, csv, json)', 'error'); return }
    const body = (await f.text()).slice(0, 3000)
    setText((v) => `${v ? `${v}\n\n` : ''}${f.name}:\n${body}`.slice(0, 4000))
    input.current?.focus()
  }

  const editMessage = (m: MessageDto) => { setText(m.text); input.current?.focus() }
  const regenerate = () => {
    if (!lastUser || busy) return
    setMessages((ms) => { const i = ms.map((x) => x.id).lastIndexOf(lastAssistantId ?? ''); return i >= 0 ? ms.slice(0, i) : ms })
    void send(lastUser.text, { regenerate: true })
  }

  const popItem = 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-hover'
  const check = (on: boolean) => (on ? <Check size={14} /> : <span className="w-3.5" />)

  return (
    <div className="relative flex h-[calc(100dvh-3rem)] min-w-0 md:h-screen">
    <div className="relative flex min-w-0 flex-1 flex-col">
      {/* minimal header */}
      <header className="flex shrink-0 items-center gap-2 px-3 py-2 md:px-5" data-assistant-ui>
        <h1 className="flex shrink-0 items-center gap-1.5 text-sm font-semibold"><Sparkles size={15} className="text-primary" aria-hidden="true" />Minflow AI</h1>
        <Menu label="Scope" text align="left" trigger={<span className="inline-flex items-center gap-1 px-1.5 text-xs"><span className="sr-only">Scope: </span>{scopeLabel}<ChevronDown size={12} aria-hidden="true" /></span>} items={[
          { label: 'Entire workspace', icon: check(scopeKey === 'workspace'), onSelect: () => setScopeKey('workspace') },
          { label: 'Selected note', icon: check(scopeKey === 'note'), onSelect: () => setScopeKey('note'), hidden: scopeNotes.length === 0 },
          { label: 'Tasks & calendar', icon: check(scopeKey === 'tasks'), onSelect: () => setScopeKey('tasks') },
        ]} />
        {scopeKey === 'note' && (
          <select aria-label="Note" value={noteId} onChange={(e) => setNoteId(e.target.value)} className="h-8 min-w-0 max-w-[10rem] cursor-pointer truncate rounded-md border border-line-strong bg-surface px-2 text-xs text-ink">
            {scopeNotes.map((n) => <option key={n.id} value={n.id}>{n.title || 'Untitled'}{n.aiExcluded ? ' (AI excluded)' : ''}</option>)}
          </select>
        )}
        {activeTitle && <span className="hidden min-w-0 truncate text-xs text-muted md:inline" title={activeTitle}>· {activeTitle}</span>}
      </header>

      {/* compact notices */}
      {(needsConsent && live) || !ws.settings.aiEnabled || !live || (live && sync.state === 'error') || error?.code === 'db_not_migrated' ? (
        <div className="mx-auto w-full max-w-3xl shrink-0 space-y-1 px-4 text-xs text-muted" role="status">
          {!ws.settings.aiEnabled && <p>AI is turned off in <Link to="/settings" className="font-medium text-primary underline">Settings → AI privacy</Link>.</p>}
          {ws.settings.aiEnabled && !live && <p>Sign in with a real account{authConfigured ? '' : ' (Supabase is not configured)'} to use the assistant. <Link to="/login" className="font-medium text-primary underline">Sign in</Link></p>}
          {live && sync.state === 'error' && <p>Workspace sync is failing ({sync.error}); answers may miss your latest changes.</p>}
          {error?.code === 'db_not_migrated' && <p className="text-danger">{error.message}</p>}
          {needsConsent && live && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface2 px-3 py-2" role="region" aria-label="AI provider consent">
              <span className="min-w-0 flex-1">Allow the AI provider to process the notes, tasks and reminders relevant to your questions? Change anytime in Settings → AI privacy.</span>
              <Button variant="primary" size="sm" disabled={!settingsLoaded} onClick={() => { updateSettings({ aiCloudConsent: true }); void flushSync() }}>Allow and continue</Button>
            </div>
          )}
        </div>
      ) : null}

      {/* conversation */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4" role="log" aria-live="polite" aria-label="Conversation">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 py-4">
          {messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">{greeting}, {ws.profile.name.split(' ')[0] || 'there'}</h1>
                <p className="mt-1 text-lg text-muted">How can I help with your workspace?</p>
              </div>
            </div>
          ) : (
            messages.map((m) => <MessageView key={m.id} m={m} streaming={m.id === streamingId} busy={busy} canRegenerate={m.id === lastAssistantId && !!lastUser} onEdit={blocked ? undefined : editMessage} onRegenerate={regenerate} onOpenChat={open} onProposalChange={patchProposal} />)
          )}
          {error && error.code !== 'db_not_migrated' && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-danger-soft px-4 py-2 text-sm">
              <span className="min-w-0 flex-1">{error.message}</span>
              {error.code === 'consent_required' && <Button size="sm" variant="primary" onClick={() => { updateSettings({ aiCloudConsent: true }); void flushSync() }}>Allow</Button>}
              {error.retry && !['consent_required', 'ai_disabled', 'message_too_long'].includes(error.code) && <Button size="sm" disabled={busy} onClick={() => void send(error.retry, { regenerate: true })}>Try again</Button>}
            </div>
          )}
        </div>
      </div>

      {/* floating composer */}
      <div className="shrink-0 px-4 pb-4 pt-1" data-assistant-ui>
        <div className="mx-auto w-full max-w-3xl">
          {((selection && useSelection) || includeDraft) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 px-2 text-xs text-muted" aria-label="Context shared with the assistant">
              {selection && useSelection && <span className="inline-flex items-center gap-1 rounded-full bg-surface2 px-2.5 py-0.5" title={selection}><Quote size={11} aria-hidden="true" />Selected text<button type="button" aria-label="Do not use the selected text" className="cursor-pointer" onClick={() => setUseSelection(false)}><X size={11} /></button></span>}
              {includeDraft && <span className="inline-flex items-center gap-1 rounded-full bg-surface2 px-2.5 py-0.5"><FileText size={11} aria-hidden="true" />Current note<button type="button" aria-label="Do not include the note" className="cursor-pointer" onClick={() => setIncludeDraft(false)}><X size={11} /></button></span>}
            </div>
          )}
          <form className="flex items-end gap-1 rounded-[1.75rem] border border-line-strong bg-surface p-1.5 shadow-md transition-colors" onSubmit={(e) => { e.preventDefault(); void send(text) }}>
            <div className="relative" data-popover>
              <button type="button" aria-label="Add context" title="Attach or add context" aria-expanded={plusOpen} disabled={blocked} onClick={() => setPlusOpen((v) => !v)} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"><Plus size={19} className={`transition-transform ${plusOpen ? 'rotate-45' : ''}`} /></button>
              {plusOpen && (
                <div role="menu" aria-label="Add context" className="absolute bottom-full left-0 z-40 mb-2 w-64 rounded-xl border border-line bg-surface p-1 shadow-lg">
                  <button type="button" role="menuitem" className={popItem} onClick={() => { setPlusOpen(false); fileInput.current?.click() }}><FileText size={15} aria-hidden="true" />Attach a text file</button>
                  {pageNote && <button type="button" role="menuitem" className={popItem} onClick={() => { setIncludeDraft((v) => !v); setPlusOpen(false) }}>{check(includeDraft)}Include open note content</button>}
                  {selection && <button type="button" role="menuitem" className={popItem} onClick={() => { setUseSelection((v) => !v); setPlusOpen(false) }}>{check(useSelection)}Include selected text</button>}
                  <p className="px-2.5 pb-1 pt-1.5 text-xs text-muted">Choose the scope from the dropdown at the top.</p>
                </div>
              )}
              <input ref={fileInput} type="file" accept=".txt,.md,.csv,.json,text/*" className="hidden" onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = '' }} />
            </div>
            <label htmlFor="ai-input" className="sr-only">Message the assistant</label>
            <textarea ref={input} id="ai-input" style={{ outline: 'none', boxShadow: 'none', border: '0' }} rows={1} maxLength={4000} disabled={blocked} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text) } }} placeholder={!ws.settings.aiEnabled ? 'AI is turned off in Settings → AI privacy' : !live ? 'Sign in with a real account to use the assistant' : needsConsent ? 'Choose “Allow and continue” above to start' : 'Ask anything about your workspace...'} className="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-5 text-ink outline-none placeholder:text-muted disabled:opacity-60" />
            <button type="button" aria-label={listening ? 'Stop dictation' : 'Dictate'} title={SR ? (listening ? 'Stop dictation' : 'Dictate') : 'Voice input is not supported in this browser'} disabled={blocked || !SR} aria-pressed={listening} onClick={toggleMic} className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-hover disabled:opacity-40 ${listening ? 'bg-primary-soft text-primary' : 'text-muted hover:text-ink'}`}><Mic size={18} /></button>
            {busy
              ? <button type="button" aria-label="Stop" onClick={() => abort.current?.abort()} className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-white"><Square size={13} fill="currentColor" /></button>
              : <button type="submit" aria-label="Send" disabled={blocked || !text.trim()} className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-white transition-opacity disabled:opacity-40"><ArrowUp size={18} /></button>}
          </form>
        </div>
      </div>
    </div>

    {/* conversation panel (right) */}
    {live && (
      <aside aria-label="Conversations" data-assistant-ui className={`relative z-20 shrink-0 border-l border-line bg-bg transition-[width] duration-200 ease-out md:overflow-hidden ${panelOpen ? 'w-14 md:w-[18.5rem]' : 'w-14'}`}>
        <div className="absolute inset-y-0 right-0 flex w-14 flex-col items-center gap-1 py-3">
          <button type="button" aria-label={panelOpen ? 'Collapse conversations panel' : 'Expand conversations panel'} title={panelOpen ? 'Collapse panel' : 'Expand panel'} aria-expanded={panelOpen} onClick={() => setPanel(!panelOpen)} className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink">
            {panelOpen ? <PanelRightClose size={19} strokeWidth={1.7} /> : <PanelRightOpen size={19} strokeWidth={1.7} />}
          </button>
          <button type="button" aria-label="New chat" title="New chat" disabled={busy} onClick={() => { startNew(); if (window.innerWidth < 768) setPanel(false) }} className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"><SquarePen size={19} strokeWidth={1.7} /></button>
          <button type="button" aria-label="Chat history" title="Chat history" aria-pressed={panelOpen} onClick={() => setPanel(true)} className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-hover hover:text-ink ${panelOpen ? 'bg-selected text-ink' : 'text-muted'}`}><History size={19} strokeWidth={1.7} /></button>
        </div>
        {panelOpen && (
          <div className="absolute inset-y-0 right-14 flex w-60 flex-col border-r border-line bg-bg px-3 py-3 md:border-r-0">
            <p className="mb-2 px-1 text-sm font-semibold">Conversations</p>
            <HistoryPanel compact items={convs} activeId={activeId} busy={busy} onNew={startNew} onOpen={(id) => { void open(id); if (window.innerWidth < 768) setPanel(false) }}
              onRename={async (id, t) => { try { await api.rename(id, t); await refreshList() } catch (e) { toast(e instanceof ApiError ? e.message : 'Rename failed', 'error') } }}
              onPin={async (id, pinned) => { try { await api.pin(id, pinned); await refreshList() } catch { toast('Could not update the conversation', 'error') } }}
              onDelete={async (id) => { try { await api.remove(id); if (id === activeId) startNew(); await refreshList() } catch { toast('Could not delete the conversation', 'error') } }} />
          </div>
        )}
      </aside>
    )}
    </div>
  )
}

interface SpeechRec {
  lang: string
  interimResults: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error?: string }) => void) | null
  start: () => void
  stop: () => void
}
