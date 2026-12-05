import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Bell, CalendarDays, Check, CheckSquare, Copy, FileText, Flag, MessageSquare, Pencil, Quote, RefreshCw } from 'lucide-react'
import { noteLink, taskLink } from '../../data/selectors'
import { toLocalId } from '../../lib/dbIds'
import type { MessageDto, Source } from './api'
import { Markdown } from './Markdown'
import { ProposalCard } from './ProposalCard'

export { Markdown as Formatted }

const ICON = { note: FileText, task: CheckSquare, event: CalendarDays, holiday: Flag, guide: BookOpen, reminder: Bell, chat: MessageSquare, context: Quote } as const
const cls = 'inline-flex max-w-full items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs hover:bg-hover'

function SourceChip({ s, onOpenChat }: { s: Source; onOpenChat: (id: string) => void }) {
  const Icon = ICON[s.kind] ?? FileText
  const inner = (
    <>
      <span className="font-semibold">[{s.ref}]</span>
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{s.title || 'Untitled'}</span>
    </>
  )
  if (s.kind === 'note' && s.noteId) return <Link to={noteLink(toLocalId(s.noteId), s.blockId)} className={cls} title={s.snippet}>{inner}</Link>
  if (s.kind === 'task' && s.id) return <Link to={taskLink(toLocalId(s.id))} className={cls} title={s.snippet}>{inner}</Link>
  if (s.kind === 'reminder' && s.id) return <Link to={`/reminders?focus=${toLocalId(s.id)}`} className={cls} title={s.snippet}>{inner}</Link>
  if (s.kind === 'holiday') return <Link to={`/calendar?view=day&date=${s.startDate ?? ''}`} className={cls} title={s.snippet}>{inner}</Link>
  if (s.kind === 'event') return <Link to={`/calendar?view=day&date=${s.startDate ?? ''}`} className={cls} title={s.snippet}>{inner}</Link>
  if (s.kind === 'chat' && s.conversationId) return <button type="button" className={`${cls} cursor-pointer`} title={s.snippet} onClick={() => onOpenChat(s.conversationId!)}>{inner}</button>
  return <span className={cls} title={s.snippet}>{inner}</span>
}

const act = 'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-40'

function Actions({ m, canRegenerate, busy, onEdit, onRegenerate }: { m: MessageDto; canRegenerate: boolean; busy: boolean; onEdit?: () => void; onRegenerate?: () => void }) {
  const [done, setDone] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(m.text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {}) }
  return (
    <div className="flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
      <button type="button" aria-label={done ? 'Copied' : 'Copy'} title="Copy" className={act} onClick={copy}>{done ? <Check size={14} /> : <Copy size={14} />}</button>
      {onEdit && <button type="button" aria-label="Edit" title="Edit and resend" disabled={busy} className={act} onClick={onEdit}><Pencil size={14} /></button>}
      {canRegenerate && onRegenerate && <button type="button" aria-label="Regenerate" title="Regenerate" disabled={busy} className={act} onClick={onRegenerate}><RefreshCw size={14} /></button>}
    </div>
  )
}

export function MessageView({ m, streaming, busy = false, canRegenerate = false, onOpenChat, onProposalChange, onEdit, onRegenerate }: {
  m: MessageDto
  streaming?: boolean
  busy?: boolean
  canRegenerate?: boolean
  onOpenChat: (id: string) => void
  onProposalChange: (messageId: string, p: MessageDto['proposals'][number]) => void
  onEdit?: (m: MessageDto) => void
  onRegenerate?: () => void
}) {
  if (m.role === 'user') {
    return (
      <div className="group flex flex-col items-end gap-0.5">
        <div className="max-w-[85%] break-words rounded-2xl bg-primary px-4 py-2 text-sm text-white"><p className="whitespace-pre-wrap">{m.text}</p></div>
        <Actions m={m} canRegenerate={false} busy={busy} onEdit={onEdit ? () => onEdit(m) : undefined} />
      </div>
    )
  }
  return (
    <div className="group flex flex-col items-start gap-1">
      <div className="max-w-[92%] rounded-2xl bg-surface2 px-4 py-2.5">
        {m.text ? <Markdown text={m.text} nSources={m.sources.length} /> : <Thinking />}
        {streaming && m.text && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-muted align-middle" aria-hidden="true" />}
      </div>
      {m.sources.length > 0 && (
        <ol className="flex max-w-[92%] flex-wrap gap-1.5" aria-label="Sources">
          {m.sources.map((s) => <li key={s.ref} className="min-w-0 max-w-full"><SourceChip s={s} onOpenChat={onOpenChat} /></li>)}
        </ol>
      )}
      {m.proposals.map((p) => <div key={p.id} className="w-full max-w-[92%]"><ProposalCard p={p} onChange={(next) => onProposalChange(m.id, next)} /></div>)}
      {m.text && !streaming && <Actions m={m} canRegenerate={canRegenerate} busy={busy} onRegenerate={onRegenerate} />}
    </div>
  )
}

export function Thinking() {
  return (
    <span className="inline-flex items-center gap-1 py-1" role="status" aria-label="Thinking">
      {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${d}ms` }} />)}
    </span>
  )
}
