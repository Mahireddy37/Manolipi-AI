import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronRight, Check, Loader2, MoreHorizontal, Star, X } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Badge, Banner, EmptyState } from '../../components/ui/Display'
import { PageSkeleton } from '../../components/ui/Skeleton'
import { serverNotifications } from '../../lib/inbox'
import { useHydration } from '../../lib/workspaceSync'
import { Button, IconButton } from '../../components/ui/Button'
import { Menu } from '../../components/ui/Menu'
import { useWorkspace } from '../../data/hooks'
import { restoreNote, unarchiveNote, updateNoteMeta } from '../../data/repository'
import { folderPath, noteLink, taskLink } from '../../data/selectors'
import { formatInstant } from '../../data/time'
import { NoteEditor, type SaveState } from './NoteEditor'
import { useNoteActions } from './useNoteActions'
import { FileText } from 'lucide-react'

export function NoteEditorPage() {
  const { noteId } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const ws = useWorkspace()
  const note = ws.notes.find((n) => n.id === noteId)
  const [save, setSave] = useState<{ state: SaveState; message?: string }>({ state: 'saved' })
  const retry = useRef<() => void>(() => {})
  const registerRetry = useCallback((fn: () => void) => { retry.current = fn }, [])
  const onSaveState = useCallback((state: SaveState, message?: string) => setSave({ state, message }), [])
  const { itemsFor, dialogs } = useNoteActions({ onRemoved: () => navigate('/notes') })
  const [tagInput, setTagInput] = useState('')
  const [title, setTitle] = useState(note?.title ?? '')

  useEffect(() => { setTitle(note?.title ?? ''); setSave({ state: 'saved' }) }, [note?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = note ? `${note.title || 'Untitled'} · Manolipi` : 'Manolipi'; return () => { document.title = 'Manolipi' } }, [note])

  // A note made on another device is not in the cached copy yet: wait for the background load before calling it missing.
  const hydration = useHydration()
  if (!note && serverNotifications() && hydration !== 'ready' && hydration !== 'error') return <PageSkeleton />
  if (!note) {
    return (
      <Page><EmptyState icon={<FileText size={24} />} message="This note doesn't exist or was permanently deleted." action={<Button variant="primary" onClick={() => navigate('/notes')}>Back to notes</Button>} /></Page>
    )
  }

  const path = folderPath(ws.folders, note.folderId)
  const linked = ws.tasks.filter((t) => t.noteId === note.id)
  const trashed = !!note.deletedAt
  const readOnly = trashed

  const addTag = () => {
    const t = tagInput.replace(/^#/, '').trim().toLowerCase()
    if (t && !note.tags.includes(t)) updateNoteMeta(note.id, { tags: [...note.tags, t] })
    setTagInput('')
  }

  return (
    <Page wide>
      <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-1 text-sm text-muted">
        <Link to="/notes" className="hover:text-ink hover:underline">Notes</Link>
        {path.map((f) => (
          <span key={f.id} className="flex items-center gap-1"><ChevronRight size={14} aria-hidden="true" /><Link to={`/notes?folder=${f.id}`} className="hover:text-ink hover:underline">{f.name}</Link></span>
        ))}
        <ChevronRight size={14} aria-hidden="true" /><span className="max-w-[40ch] truncate text-ink" aria-current="page">{note.title || 'Untitled'}</span>
      </nav>

      {trashed && (
        <div className="mb-4"><Banner tone="amber">This note is in the trash and is read-only. <button className="font-medium text-primary underline" onClick={() => restoreNote(note.id)}>Restore it</button> to edit.</Banner></div>
      )}
      {note.archivedAt && !trashed && (
        <div className="mb-4"><Banner tone="blue">This note is archived. <button className="font-medium text-primary underline" onClick={() => unarchiveNote(note.id)}>Unarchive</button></Banner></div>
      )}

      {save.state === 'error' && save.message && <div className="mb-4"><Banner tone="red">{save.message}</Banner></div>}

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0">
          <div className="mb-2 flex items-start gap-2">
            <input
              aria-label="Note title"
              value={title}
              readOnly={readOnly}
              placeholder="Untitled"
              onChange={(e) => { setTitle(e.target.value); updateNoteMeta(note.id, { title: e.target.value }) }}
              className="min-w-0 flex-1 bg-transparent text-3xl font-bold tracking-tight text-ink placeholder:text-faint focus:outline-none md:text-4xl"
            />
            <div className="flex shrink-0 items-center gap-1 pt-1.5">
              <SaveStatus save={save} onRetry={() => retry.current()} />
              <IconButton label={note.favorite ? 'Remove from favorites' : 'Add to favorites'} active={note.favorite} onClick={() => updateNoteMeta(note.id, { favorite: !note.favorite })} disabled={readOnly}>
                <Star size={17} fill={note.favorite ? 'currentColor' : 'none'} />
              </IconButton>
              <Menu label="Note actions" trigger={<MoreHorizontal size={18} />} items={itemsFor(note)} />
            </div>
          </div>

          <div className="mb-5 flex flex-wrap items-center gap-1.5">
            {note.tags.map((t) => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full border border-blush-strong bg-blush px-2 py-0.5 text-xs text-blush-ink">
                <Link to={`/notes?tag=${encodeURIComponent(t)}`} className="hover:underline">#{t}</Link>
                {!readOnly && <button type="button" aria-label={`Remove tag ${t}`} className="cursor-pointer rounded-full hover:bg-blush-strong" onClick={() => updateNoteMeta(note.id, { tags: note.tags.filter((x) => x !== t) })}><X size={12} /></button>}
              </span>
            ))}
            {!readOnly && (
              <input
                aria-label="Add tag"
                value={tagInput}
                placeholder="Add tag…"
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag() } }}
                onBlur={addTag}
                className="w-24 rounded-full bg-transparent px-2 py-0.5 text-xs placeholder:text-faint focus:outline-none"
              />
            )}
            {note.aiExcluded && <Badge tone="neutral" title="Excluded from AI answers">AI excluded</Badge>}
          </div>

          <NoteEditor key={note.id} note={note} readOnly={readOnly} focusBlockId={params.get('block')} onSaveState={onSaveState} registerRetry={registerRetry} />
        </div>

        <aside aria-label="Note details" className="space-y-5 text-sm xl:pt-20">
          <section>
            <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Linked tasks</h2>
            {linked.length === 0 ? (
              <p className="text-muted">No tasks yet. Select text or a checklist item and choose <strong>Create task</strong>.</p>
            ) : (
              <ul className="space-y-1.5">
                {linked.map((t) => (
                  <li key={t.id} className="rounded-lg border border-line px-2.5 py-1.5">
                    <Link to={taskLink(t.id)} className={`block hover:underline ${t.status === 'completed' ? 'text-faint line-through' : ''}`}>{t.title}</Link>
                    {t.sourceBlockId && <Link to={noteLink(note.id, t.sourceBlockId)} className="text-xs text-muted hover:underline">Jump to source block</Link>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="text-xs text-muted">
            <p>Revision {note.revision}</p>
            <p>Edited {formatInstant(note.updatedAt, ws.profile.timezone)}</p>
          </section>
        </aside>
      </div>
      {dialogs}
    </Page>
  )
}

function SaveStatus({ save, onRetry }: { save: { state: SaveState; message?: string }; onRetry: () => void }) {
  return (
    <div className="mr-1 flex items-center gap-1.5 text-xs" role="status" aria-live="polite">
      {save.state === 'saving' && <span className="flex items-center gap-1 text-muted"><Loader2 size={13} className="animate-spin" aria-hidden="true" />Saving…</span>}
      {save.state === 'saved' && <span className="flex items-center gap-1 text-muted"><Check size={13} aria-hidden="true" />Saved</span>}
      {save.state === 'error' && (
        <span className="flex items-center gap-1.5 text-danger" title={save.message}>
          <AlertTriangle size={13} aria-hidden="true" />Save failed
          <button type="button" className="cursor-pointer font-medium underline" onClick={onRetry}>Retry</button>
        </span>
      )}
    </div>
  )
}
