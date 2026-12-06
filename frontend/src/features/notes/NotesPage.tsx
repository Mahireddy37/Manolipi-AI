import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Archive, Clock, FileText, Folder as FolderIcon, FolderPlus, MoreHorizontal, Pin, Plus, Star, Tag, Trash2 } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { Badge, EmptyState, PageHeader } from '../../components/ui/Display'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import { Field, Input, Select } from '../../components/ui/Form'
import { Menu } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { createFolder, createNote, deleteFolder, deleteNotesPermanently, moveFolder, renameFolder } from '../../data/repository'
import { allTags, descendantFolderIds, folderPath } from '../../data/selectors'
import { relativeTime } from '../../data/time'
import type { Folder, Note } from '../../data/types'
import { flattenFolders } from './folderUtils'
import { useNoteActions } from './useNoteActions'

type Filter = 'all' | 'recent' | 'favorites' | 'pinned' | 'archived' | 'trash'
const FILTERS: { key: Filter; label: string; icon: typeof FileText }[] = [
  { key: 'all', label: 'All notes', icon: FileText },
  { key: 'recent', label: 'Recently edited', icon: Clock },
  { key: 'favorites', label: 'Favorites', icon: Star },
  { key: 'pinned', label: 'Pinned', icon: Pin },
  { key: 'archived', label: 'Archived', icon: Archive },
  { key: 'trash', label: 'Trash', icon: Trash2 },
]

type FolderDialog = { mode: 'new'; parentId: string | null } | { mode: 'rename'; folder: Folder } | { mode: 'move'; folder: Folder } | null

export function NotesPage() {
  const ws = useWorkspace()
  const navigate = useNavigate()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const filter = (params.get('filter') as Filter | null) ?? 'all'
  const folderId = params.get('folder')
  const tag = params.get('tag')
  const { itemsFor, dialogs } = useNoteActions()
  const [folderDlg, setFolderDlg] = useState<FolderDialog>(null)
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  const [folderError, setFolderError] = useState('')
  const [deleteFolderId, setDeleteFolderId] = useState<string | null>(null)
  const [emptyTrash, setEmptyTrash] = useState(false)

  const flat = useMemo(() => flattenFolders(ws.folders), [ws.folders])
  const tags = useMemo(() => allTags(ws.notes.filter((n) => !n.deletedAt)), [ws.notes])

  const notes = useMemo(() => {
    let list: Note[]
    if (filter === 'trash') list = ws.notes.filter((n) => n.deletedAt)
    else if (filter === 'archived') list = ws.notes.filter((n) => n.archivedAt && !n.deletedAt)
    else {
      list = ws.notes.filter((n) => !n.deletedAt && !n.archivedAt)
      if (filter === 'favorites') list = list.filter((n) => n.favorite)
      if (filter === 'pinned') list = list.filter((n) => n.pinned)
      if (folderId) {
        const ids = descendantFolderIds(ws.folders, folderId)
        list = list.filter((n) => n.folderId && ids.has(n.folderId))
      }
      if (tag) list = list.filter((n) => n.tags.includes(tag))
    }
    const sorted = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return filter === 'recent' ? sorted.slice(0, 15) : sorted
  }, [ws.notes, ws.folders, filter, folderId, tag])

  const heading = folderId ? ws.folders.find((f) => f.id === folderId)?.name ?? 'Folder' : tag ? `#${tag}` : FILTERS.find((f) => f.key === filter)!.label

  const go = (q: Record<string, string>) => setParams(q)
  const newNote = () => {
    const n = createNote({ folderId: folderId && ws.folders.some((f) => f.id === folderId) ? folderId : null })
    navigate(`/notes/${n.id}`)
  }

  const openFolderDialog = (d: FolderDialog) => {
    setFolderError('')
    if (d?.mode === 'new') { setName(''); setParent(d.parentId ?? '') }
    if (d?.mode === 'rename') setName(d.folder.name)
    if (d?.mode === 'move') setParent(d.folder.parentId ?? '')
    setFolderDlg(d)
  }
  const submitFolder = () => {
    if (!folderDlg) return
    if (folderDlg.mode === 'new') {
      if (!name.trim()) return setFolderError('Enter a folder name.')
      createFolder(name, parent || null)
    } else if (folderDlg.mode === 'rename') {
      if (!name.trim()) return setFolderError('Enter a folder name.')
      renameFolder(folderDlg.folder.id, name)
    } else {
      const r = moveFolder(folderDlg.folder.id, parent || null)
      if (!r.ok) return setFolderError(r.error ?? 'Cannot move folder.')
    }
    setFolderDlg(null)
  }

  const trashCount = ws.notes.filter((n) => n.deletedAt).length

  return (
    <Page wide>
      <PageHeader
        title="Notes"
        subtitle="Capture ideas, meeting notes and checklists."
        actions={<><Button icon={<FolderPlus size={16} />} onClick={() => openFolderDialog({ mode: 'new', parentId: folderId })}>New folder</Button><Button variant="primary" icon={<Plus size={16} />} onClick={newNote}>New note</Button></>}
      />
      <div className="grid gap-8 md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Note filters and folders" className="space-y-5 text-sm">
          <ul className="space-y-0.5">
            {FILTERS.map(({ key, label, icon: Icon }) => {
              const active = !folderId && !tag && filter === key
              return (
                <li key={key}>
                  <button type="button" aria-current={active ? 'page' : undefined} onClick={() => go(key === 'all' ? {} : { filter: key })} className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left ${active ? 'bg-selected font-medium' : 'hover:bg-hover'}`}>
                    <Icon size={16} strokeWidth={1.7} aria-hidden="true" className="text-muted" />{label}
                    {key === 'trash' && trashCount > 0 && <span className="ml-auto text-xs text-muted">{trashCount}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          <section aria-label="Folders">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-muted">Folders</h2>
            {flat.length === 0 && <p className="px-2.5 text-xs text-muted">Create your first folder.</p>}
            <ul>
              {flat.map((f) => {
                const full = ws.folders.find((x) => x.id === f.id)!
                const active = folderId === f.id
                return (
                  <li key={f.id} className="group flex items-center" style={{ paddingLeft: `${f.depth * 0.9}rem` }}>
                    <button type="button" aria-current={active ? 'page' : undefined} onClick={() => go({ folder: f.id })} className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left ${active ? 'bg-selected font-medium' : 'hover:bg-hover'}`}>
                      <FolderIcon size={16} strokeWidth={1.7} aria-hidden="true" className="shrink-0 text-muted" /><span className="truncate">{f.name}</span>
                    </button>
                    <Menu label={`Folder actions: ${f.name}`} trigger={<MoreHorizontal size={16} />} items={[
                      { label: 'New subfolder', onSelect: () => openFolderDialog({ mode: 'new', parentId: f.id }) },
                      { label: 'Rename', onSelect: () => openFolderDialog({ mode: 'rename', folder: full }) },
                      { label: 'Move…', onSelect: () => openFolderDialog({ mode: 'move', folder: full }) },
                      { label: 'Delete folder', danger: true, onSelect: () => setDeleteFolderId(f.id) },
                    ]} />
                  </li>
                )
              })}
            </ul>
          </section>
          {tags.length > 0 && (
            <section aria-label="Tags">
              <h2 className="px-2.5 pb-1 text-xs font-medium text-muted">Tags</h2>
              <ul>
                {tags.map(({ tag: t, count }) => (
                  <li key={t}>
                    <button type="button" aria-current={tag === t ? 'page' : undefined} onClick={() => go({ tag: t })} className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1 text-left ${tag === t ? 'bg-selected font-medium' : 'hover:bg-hover'}`}>
                      <Tag size={14} aria-hidden="true" className="text-muted" />{t}<span className="ml-auto text-xs text-muted">{count}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </nav>

        <section aria-label={heading}>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-sm font-medium text-muted">{heading} <span className="text-faint">· {notes.length}</span></h2>
            {filter === 'trash' && trashCount > 0 && <Button size="sm" variant="ghost" className="text-danger" onClick={() => setEmptyTrash(true)}>Empty trash…</Button>}
          </div>
          {filter === 'trash' && <p className="mb-2 px-1 text-xs text-muted">Notes stay in the trash until you delete them permanently (the DPR proposes a 30-day recovery window).</p>}
          {notes.length === 0 ? (
            <div className="rounded-xl border border-line"><EmptyState icon={<FileText size={24} />} message={filter === 'trash' ? 'Trash is empty.' : 'Create your first note.'} action={filter !== 'trash' && filter !== 'archived' ? <Button variant="primary" onClick={newNote}>New note</Button> : undefined} /></div>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {notes.map((n) => {
                const path = folderPath(ws.folders, n.folderId).map((f) => f.name).join(' / ')
                return (
                  <li key={n.id} className="group flex items-start gap-2 px-4 py-3 hover:bg-hover">
                    <Link to={`/notes/${n.id}`} className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {n.pinned && <Pin size={13} aria-label="Pinned" className="text-muted" />}
                        {n.favorite && <Star size={13} aria-label="Favorite" className="text-muted" fill="currentColor" />}
                        <span className="truncate">{n.title || 'Untitled'}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-1 block text-sm text-muted">{n.plainText.replace(/\n+/g, ' ').slice(0, 140) || 'Empty note'}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {path && <span className="flex items-center gap-1"><FolderIcon size={12} aria-hidden="true" />{path}</span>}
                        <span>Edited {relativeTime(n.updatedAt)}</span>
                        {n.tags.map((t) => <Badge key={t} tone="blush">#{t}</Badge>)}
                      </span>
                    </Link>
                    <Menu label={`Actions for ${n.title || 'Untitled'}`} trigger={<MoreHorizontal size={17} />} items={itemsFor(n)} />
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <Dialog
        open={!!folderDlg}
        onClose={() => setFolderDlg(null)}
        width="sm"
        title={folderDlg?.mode === 'new' ? 'New folder' : folderDlg?.mode === 'rename' ? 'Rename folder' : 'Move folder'}
        footer={<><Button onClick={() => setFolderDlg(null)}>Cancel</Button><Button variant="primary" onClick={submitFolder}>{folderDlg?.mode === 'move' ? 'Move' : 'Save'}</Button></>}
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submitFolder() }}>
          {folderDlg?.mode !== 'move' && <Field label="Name">{(id) => <Input id={id} data-autofocus value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
          {folderDlg?.mode !== 'rename' && (
            <Field label={folderDlg?.mode === 'new' ? 'Inside' : 'New parent folder'}>
              {(id) => (
                <Select id={id} value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">Top level</option>
                  {flat.map((f) => <option key={f.id} value={f.id}>{'— '.repeat(f.depth)}{f.name}</option>)}
                </Select>
              )}
            </Field>
          )}
          {folderError && <p role="alert" className="text-sm text-danger">{folderError}</p>}
        </form>
      </Dialog>

      <ConfirmDialog open={!!deleteFolderId} danger title="Delete folder?" confirmLabel="Delete folder" message="Notes and subfolders inside move up one level. Nothing else is deleted." onCancel={() => setDeleteFolderId(null)} onConfirm={() => { if (deleteFolderId) deleteFolder(deleteFolderId); if (folderId === deleteFolderId) setParams({}); setDeleteFolderId(null) }} />
      <ConfirmDialog
        open={emptyTrash}
        danger
        title="Empty trash permanently?"
        confirmLabel={`Delete ${trashCount} note(s) forever`}
        message={<>All {trashCount} note(s) in the trash will be deleted permanently. <strong>This cannot be undone.</strong></>}
        onCancel={() => setEmptyTrash(false)}
        onConfirm={() => { deleteNotesPermanently(ws.notes.filter((n) => n.deletedAt).map((n) => n.id)); setEmptyTrash(false); toast('Trash emptied') }}
      />
      {dialogs}
    </Page>
  )
}
