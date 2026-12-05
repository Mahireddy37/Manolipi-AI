import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Archive, ArchiveRestore, Copy, Download, EyeOff, FileJson, FolderInput, Pin, PinOff, RotateCcw, Star, StarOff, Trash2, XCircle } from 'lucide-react'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Button'
import { Field, Select } from '../../components/ui/Form'
import type { MenuItem } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { archiveNote, deleteNotesPermanently, duplicateNote, restoreNote, trashNote, unarchiveNote, updateNoteMeta } from '../../data/repository'
import { download, noteToMarkdown, safeName } from '../../data/exporters'
import type { Note } from '../../data/types'
import { flattenFolders } from './folderUtils'

/** One definition of the per-note action menu, used by both the notes list and the editor. */
export function useNoteActions(opts: { onRemoved?: (note: Note) => void } = {}): { itemsFor: (n: Note) => MenuItem[]; dialogs: ReactNode } {
  const ws = useWorkspace()
  const navigate = useNavigate()
  const toast = useToast()
  const [moving, setMoving] = useState<Note | null>(null)
  const [target, setTarget] = useState('')
  const [deleting, setDeleting] = useState<Note | null>(null)

  const itemsFor = (n: Note): MenuItem[] => {
    if (n.deletedAt) {
      return [
        { label: 'Restore from trash', icon: <RotateCcw size={15} />, onSelect: () => { restoreNote(n.id); toast('Note restored') } },
        { label: 'Delete permanently…', icon: <XCircle size={15} />, danger: true, onSelect: () => setDeleting(n) },
      ]
    }
    return [
      { label: n.favorite ? 'Remove from favorites' : 'Add to favorites', icon: n.favorite ? <StarOff size={15} /> : <Star size={15} />, onSelect: () => updateNoteMeta(n.id, { favorite: !n.favorite }) },
      { label: n.pinned ? 'Unpin' : 'Pin to sidebar', icon: n.pinned ? <PinOff size={15} /> : <Pin size={15} />, onSelect: () => updateNoteMeta(n.id, { pinned: !n.pinned }) },
      { label: 'Move to folder…', icon: <FolderInput size={15} />, onSelect: () => { setTarget(n.folderId ?? ''); setMoving(n) } },
      { label: 'Duplicate', icon: <Copy size={15} />, onSelect: () => { const c = duplicateNote(n.id); if (c) { toast('Note duplicated'); navigate(`/notes/${c.id}`) } } },
      n.archivedAt
        ? { label: 'Unarchive', icon: <ArchiveRestore size={15} />, onSelect: () => { unarchiveNote(n.id); toast('Note unarchived') } }
        : { label: 'Archive', icon: <Archive size={15} />, onSelect: () => { archiveNote(n.id); toast('Note archived'); opts.onRemoved?.(n) } },
      { label: n.aiExcluded ? 'Include in AI answers' : 'Exclude from AI', icon: <EyeOff size={15} />, onSelect: () => updateNoteMeta(n.id, { aiExcluded: !n.aiExcluded }) },
      { label: 'Export as Markdown', icon: <Download size={15} />, onSelect: () => download(`${safeName(n.title)}.md`, noteToMarkdown(n), 'text/markdown') },
      { label: 'Export as JSON', icon: <FileJson size={15} />, onSelect: () => download(`${safeName(n.title)}.json`, JSON.stringify(n, null, 2), 'application/json') },
      { label: 'Move to trash', icon: <Trash2 size={15} />, danger: true, onSelect: () => { trashNote(n.id); toast('Moved to trash'); opts.onRemoved?.(n) } },
    ]
  }

  const dialogs = (
    <>
      <Dialog
        open={!!moving}
        onClose={() => setMoving(null)}
        title="Move note"
        width="sm"
        footer={<><Button onClick={() => setMoving(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (moving) updateNoteMeta(moving.id, { folderId: target || null }); setMoving(null); toast('Note moved') }}>Move</Button></>}
      >
        <Field label="Destination folder">
          {(id) => (
            <Select id={id} data-autofocus value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Notes (top level)</option>
              {flattenFolders(ws.folders).map((f) => <option key={f.id} value={f.id}>{'— '.repeat(f.depth)}{f.name}</option>)}
            </Select>
          )}
        </Field>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        danger
        title="Delete permanently?"
        confirmLabel="Delete permanently"
        message={<>“{deleting?.title}” will be deleted for good, including its text. Linked tasks stay but lose their source link. <strong>This cannot be undone.</strong></>}
        onCancel={() => setDeleting(null)}
        onConfirm={() => { if (deleting) { deleteNotesPermanently([deleting.id]); opts.onRemoved?.(deleting); toast('Note deleted permanently') } setDeleting(null) }}
      />
    </>
  )
  return { itemsFor, dialogs }
}
