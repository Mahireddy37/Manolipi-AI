import { useState } from 'react'
import { MoreHorizontal, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { Input } from '../../components/ui/Form'
import { Menu } from '../../components/ui/Menu'
import type { ConversationDto } from './api'

export function HistoryPanel({ items, activeId, busy, compact, onNew, onOpen, onRename, onPin, onDelete }: {
  compact?: boolean
  items: ConversationDto[]
  activeId: string | null
  busy: boolean
  onNew: () => void
  onOpen: (id: string) => void
  onRename: (id: string, title: string) => void
  onPin: (id: string, pinned: boolean) => void
  onDelete: (id: string) => void
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [deleting, setDeleting] = useState<ConversationDto | null>(null)
  const pinned = items.filter((c) => c.pinned)
  const rest = items.filter((c) => !c.pinned)

  const row = (c: ConversationDto) => (
    <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === activeId ? 'bg-selected' : 'hover:bg-hover'}`}>
      {renaming === c.id ? (
        <form className="flex-1 p-1" onSubmit={(e) => { e.preventDefault(); if (title.trim()) onRename(c.id, title.trim()); setRenaming(null) }}>
          <Input autoFocus aria-label="Conversation title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} onBlur={() => setRenaming(null)} onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null) }} />
        </form>
      ) : (
        <button type="button" disabled={busy} onClick={() => onOpen(c.id)} aria-current={c.id === activeId ? 'true' : undefined} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-left text-sm disabled:opacity-60">
          {c.pinned && <Pin size={12} className="shrink-0 text-muted" aria-label="Pinned" />}
          <span className="truncate">{c.title}</span>
        </button>
      )}
      {renaming !== c.id && (
        <Menu label={`Actions for ${c.title}`} trigger={<MoreHorizontal size={16} />} items={[
          { label: 'Rename', icon: <Pencil size={14} />, onSelect: () => { setTitle(c.title); setRenaming(c.id) } },
          { label: c.pinned ? 'Unpin' : 'Pin', icon: c.pinned ? <PinOff size={14} /> : <Pin size={14} />, onSelect: () => onPin(c.id, !c.pinned) },
          { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onSelect: () => setDeleting(c) },
        ]} />
      )}
    </li>
  )

  return (
    <aside aria-label="Conversation history" className={`flex flex-col gap-2 ${compact ? 'h-full min-h-0' : ''}`} data-assistant-ui>
      {!compact && <Button variant="secondary" icon={<Plus size={15} />} disabled={busy} onClick={onNew} className="w-full justify-center">New chat</Button>}
      {items.length === 0 ? (
        <p className="px-1 text-sm text-muted">Your conversations are saved to your account and will appear here.</p>
      ) : (
        <div className={`space-y-3 overflow-y-auto pr-1 ${compact ? 'min-h-0 flex-1' : 'max-h-[28rem]'}`}>
          {pinned.length > 0 && <div><p className="mb-1 px-1 text-xs font-medium text-muted">Pinned</p><ul className="space-y-0.5">{pinned.map(row)}</ul></div>}
          {rest.length > 0 && <div><p className="mb-1 px-1 text-xs font-medium text-muted">Recent</p><ul className="space-y-0.5">{rest.map(row)}</ul></div>}
        </div>
      )}
      <ConfirmDialog open={!!deleting} title="Delete conversation?" message={`“${deleting?.title ?? ''}” and its messages will be permanently deleted. Tasks and reminders you already confirmed are not affected.`} confirmLabel="Delete" danger onCancel={() => setDeleting(null)} onConfirm={() => { if (deleting) onDelete(deleting.id); setDeleting(null) }} />
    </aside>
  )
}
