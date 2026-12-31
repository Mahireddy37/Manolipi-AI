import { useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckSquare, FileText, Search } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Badge, EmptyState, Highlight, PageHeader } from '../../components/ui/Display'
import { useWorkspace } from '../../data/hooks'
import { folderPath, noteLink, taskLink } from '../../data/selectors'
import { searchNotes, searchTasks } from './searchNotes'

export function SearchPage() {
  const ws = useWorkspace()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (params.get('focus')) input.current?.focus()
  }, [params])

  const noteHits = useMemo(() => searchNotes(ws.notes, q), [ws.notes, q])
  const taskHits = useMemo(() => searchTasks(ws.tasks, q), [ws.tasks, q])

  return (
    <Page>
      <PageHeader title="Search" subtitle="Find notes by title, text and tags. Semantic search arrives with the RAG backend." />
      <div role="search" className="relative mb-6">
        <Search size={18} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          ref={input}
          type="search"
          aria-label="Search notes and tasks"
          placeholder="Search titles, content and #tags"
          value={q}
          onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
          className="h-11 w-full rounded-xl border border-line-strong bg-surface pl-10 pr-3 text-base placeholder:text-faint"
        />
      </div>

      {!q.trim() ? (
        <div className="rounded-xl border border-line"><EmptyState always icon={<Search size={24} />} message="Type to search your workspace. Press Ctrl+K from anywhere to come back here." /></div>
      ) : (
        <div className="space-y-8" aria-live="polite">
          <section aria-label="Note results">
            <h2 className="mb-2 px-1 text-sm font-medium text-muted">Notes · {noteHits.length}</h2>
            {noteHits.length === 0 ? (
              <div className="rounded-xl border border-line"><EmptyState compact icon={<FileText size={22} />} message={`No notes match “${q}”.`} /></div>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {noteHits.map(({ note, snippet, blockId, matchedIn }) => (
                  <li key={note.id}>
                    <Link to={noteLink(note.id, blockId, q)} className="block px-4 py-3 hover:bg-hover">
                      <span className="block text-sm font-medium"><Highlight text={note.title || 'Untitled'} query={q} /></span>
                      <span className="mt-0.5 block text-sm text-muted"><Highlight text={snippet} query={q} /></span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {folderPath(ws.folders, note.folderId).map((f) => f.name).join(' / ') || 'Top level'}
                        {note.tags.map((t) => <Badge key={t} tone="blush"><Highlight text={`#${t}`} query={q} /></Badge>)}
                        <span>Matched in {matchedIn.join(', ')}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {taskHits.length > 0 && (
            <section aria-label="Task results">
              <h2 className="mb-2 px-1 text-sm font-medium text-muted">Tasks · {taskHits.length}</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {taskHits.map((t) => (
                  <li key={t.id}>
                    <Link to={taskLink(t.id)} className="flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-hover">
                      <CheckSquare size={15} aria-hidden="true" className="text-muted" />
                      <Highlight text={t.title} query={q} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Page>
  )
}
