import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, FileText, Plus, Trash2 } from 'lucide-react'
import { Dialog, ConfirmDialog } from '../../components/ui/Dialog'
import { Button, IconButton } from '../../components/ui/Button'
import { Field, Input, Select, Textarea } from '../../components/ui/Form'
import { DatePicker, TimePicker, tzLabel } from '../../components/ui/DateTime'
import { Badge } from '../../components/ui/Display'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { createTask, deleteReminder, deleteTask, saveReminder, setTaskStatus, updateTask, pausedReminderCount } from '../../data/repository'
import { noteLink } from '../../data/selectors'
import { formatInstant } from '../../data/time'
import { REPEAT_LABEL } from '../../data/schedule'
import type { Priority, Subtask, Task, TaskStatus } from '../../data/types'
import { PRIORITY_LABEL, STATUS_LABEL } from './taskMeta'
import { ReminderFormDialog } from '../reminders/ReminderFormDialog'

export interface TaskDraft {
  title?: string
  description?: string
  dueDate?: string | null
  dueTime?: string | null
  priority?: Priority
  noteId?: string | null
  sourceBlockId?: string | null
  sourceText?: string | null
}

interface Props {
  open: boolean
  onClose: () => void
  /** Existing task to edit (opens as a side panel with subtasks and reminders). */
  task?: Task | null
  /** Prefill for a new task, e.g. from a note's checklist item. */
  draft?: TaskDraft
  /** Offer a "remind me" option while creating. */
  offerReminder?: boolean
  onCreated?: (t: Task) => void
}

const parseTags = (s: string) => [...new Set(s.split(/[,\s]+/).map((t) => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean))]

export function TaskFormDialog({ open, onClose, task, draft, offerReminder, onCreated }: Props) {
  const ws = useWorkspace()
  const toast = useToast()
  const submitting = useRef(false)
  const [creating, setCreating] = useState(false)
  const editing = !!task
  const live = task ? ws.tasks.find((t) => t.id === task.id) ?? task : null
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [dueTime, setDueTime] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [status, setStatus] = useState<TaskStatus>('backlog')
  const [tags, setTags] = useState('')
  const [subtasks, setSubtasks] = useState<Subtask[]>([])
  const [newSub, setNewSub] = useState('')
  const [remind, setRemind] = useState(false)
  const [error, setError] = useState('')
  const [reminderOpen, setReminderOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [restorePrompt, setRestorePrompt] = useState(false)

  useEffect(() => {
    if (!open) return
    submitting.current = false
    setCreating(false)
    const src = task ?? null
    setTitle(src?.title ?? draft?.title ?? '')
    setDescription(src?.description ?? draft?.description ?? '')
    setDueDate(src?.dueDate ?? draft?.dueDate ?? '')
    setDueTime(src?.dueTime ?? draft?.dueTime ?? '')
    setPriority(src?.priority ?? draft?.priority ?? 'medium')
    setStatus(src?.status ?? 'backlog')
    setTags(src?.tags.join(', ') ?? '')
    setSubtasks(src?.subtasks ?? [])
    setNewSub('')
    setRemind(false)
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id])

  const tz = ws.profile.timezone
  const sourceNoteId = live?.noteId ?? draft?.noteId ?? null
  const sourceNote = sourceNoteId ? ws.notes.find((n) => n.id === sourceNoteId) : null
  const sourceBlock = live?.sourceBlockId ?? draft?.sourceBlockId ?? null
  const sourceText = live?.sourceText ?? draft?.sourceText ?? null
  const reminders = live ? ws.reminders.filter((r) => r.taskId === live.id) : []

  const save = () => {
    if (!title.trim()) return setError('A task needs a title.')
    const fields = {
      title: title.trim(), description, dueDate: dueDate || null, dueTime: dueDate && dueTime ? dueTime : null, priority, tags: parseTags(tags),
      subtasks: subtasks.filter((s) => s.title.trim()),
    }
    if (live) {
      updateTask(live.id, fields)
      if (status !== live.status) {
        if (live.status === 'completed' && pausedReminderCount(live.id) > 0) {
          setRestorePrompt(true)
          return
        }
        setTaskStatus(live.id, status)
      }
      onClose()
      return
    }
    if (submitting.current) return
    submitting.current = true
    setCreating(true)
    setError('')
    // Let "Creating..." paint before the write, then close only if it succeeded.
    setTimeout(() => {
      try {
        const created = createTask({ ...fields, status, timezone: tz, noteId: draft?.noteId ?? null, sourceBlockId: draft?.sourceBlockId ?? null, sourceText: draft?.sourceText ?? null })
        if (remind && fields.dueDate) {
          saveReminder({ title: `Reminder: ${fields.title}`, taskId: created.id, noteId: null, eventId: null, scheduleLocal: `${fields.dueDate}T${fields.dueTime ?? '09:00'}`, timezone: tz, repeat: 'none', channel: 'in_app', enabled: true })
        }
        toast('Task created successfully.')
        onCreated?.(created)
        onClose()
      } catch {
        // Keep the dialog open with everything the user typed.
        submitting.current = false
        setCreating(false)
        setError('Could not create the task. Please try again.')
        toast('Could not create the task. Please try again.', 'error')
      }
    }, 0)
  }

  const finishRestore = (restore: boolean) => {
    if (live) setTaskStatus(live.id, status, { restoreReminders: restore })
    setRestorePrompt(false)
    onClose()
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        width="xl"
        title={editing ? 'Task details' : 'New task'}
        description={editing ? undefined : 'Create a task. Tasks stay linked to their source note.'}
        footer={
          <>
            {editing && live && <Button variant="ghost" className="mr-auto text-danger" icon={<Trash2 size={15} />} onClick={() => setConfirmDelete(true)}>Delete</Button>}
            <Button onClick={onClose} disabled={creating}>Cancel</Button>
            <Button variant="primary" onClick={save} disabled={creating} aria-busy={creating}>{editing ? 'Save changes' : creating ? 'Creating...' : 'Create task'}</Button>
          </>
        }
      >
        <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); save() }}>
          <Field label="Title" error={error}>{(id) => <Input id={id} data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!error} />}</Field>
          <Field label="Description">{(id) => <Textarea id={id} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="min-h-16" />}</Field>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
            <Field label="Due date">{(id) => <DatePicker id={id} tz={tz} value={dueDate} onChange={(v) => { setDueDate(v); if (!v) setDueTime('') }} />}</Field>
            <Field label={dueDate ? `Due time (${tzLabel(tz)})` : 'Due time'}>{(id) => <TimePicker id={id} tz={tz} disabled={!dueDate} value={dueTime} onChange={setDueTime} />}</Field>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
            <Field label="Priority">
              {(id) => <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{(['low', 'medium', 'high'] as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</Select>}
            </Field>
            <Field label="Status">
              {(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>{(Object.keys(STATUS_LABEL) as TaskStatus[]).map((p) => <option key={p} value={p}>{STATUS_LABEL[p]}</option>)}</Select>}
            </Field>
          </div>
          <Field label="Tags (comma or space separated)">{(id) => <Input id={id} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="work, api" />}</Field>

          <fieldset className="space-y-1.5">
            <legend className="text-xs font-medium text-muted">Subtasks</legend>
            {subtasks.map((s) => (
              <div key={s.id} className="flex items-center gap-2">
                <input type="checkbox" aria-label={`Done: ${s.title}`} checked={s.done} onChange={() => setSubtasks((x) => x.map((y) => (y.id === s.id ? { ...y, done: !y.done } : y)))} className="h-4 w-4 accent-[var(--primary)]" />
                <Input aria-label="Subtask title" value={s.title} onChange={(e) => setSubtasks((x) => x.map((y) => (y.id === s.id ? { ...y, title: e.target.value } : y)))} className={s.done ? 'text-faint line-through' : ''} />
                <IconButton label={`Remove subtask ${s.title}`} onClick={() => setSubtasks((x) => x.filter((y) => y.id !== s.id))}><Trash2 size={15} /></IconButton>
              </div>
            ))}
            <div className="flex gap-2">
              <Input aria-label="New subtask" placeholder="Add a subtask" value={newSub} onChange={(e) => setNewSub(e.target.value)} onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (newSub.trim()) { setSubtasks((x) => [...x, { id: crypto.randomUUID(), title: newSub.trim(), done: false }]); setNewSub('') }
                }
              }} />
              <Button icon={<Plus size={15} />} onClick={() => { if (newSub.trim()) { setSubtasks((x) => [...x, { id: crypto.randomUUID(), title: newSub.trim(), done: false }]); setNewSub('') } }}>Add</Button>
            </div>
          </fieldset>

          {(sourceNote || sourceText) && (
            <div className="rounded-lg border border-line bg-surface2 p-3 text-sm">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted"><FileText size={14} /> Source</p>
              {sourceText && <blockquote className="mb-1.5 border-l-2 border-blush-strong pl-2 text-muted">{sourceText}</blockquote>}
              {sourceNote ? (
                <Link to={noteLink(sourceNote.id, sourceBlock)} onClick={onClose} className="font-medium text-primary hover:underline">Open in “{sourceNote.title || 'Untitled'}”</Link>
              ) : (
                <span className="text-muted">The source note is no longer available.</span>
              )}
            </div>
          )}

          {!editing && offerReminder && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={remind} disabled={!dueDate} onChange={(e) => setRemind(e.target.checked)} className="h-4 w-4 accent-[var(--primary)]" />
              Remind me at the due time{!dueDate && ' (set a due date first)'}
            </label>
          )}

          {editing && live && (
            <div className="space-y-1.5 border-t border-line pt-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-medium"><Bell size={15} /> Reminders</h3>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setReminderOpen(true)}>Add reminder</Button>
              </div>
              {reminders.length === 0 && <p className="text-sm text-muted">No reminders linked to this task.</p>}
              {reminders.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">{r.title}</p>
                    <p className="text-xs text-muted">{formatInstant(new Date(`${r.scheduleLocal}:00Z`).toISOString(), 'UTC')} · {REPEAT_LABEL[r.repeat]} · {r.timezone}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {r.disabledByTask ? <Badge tone="amber">Paused (task completed)</Badge> : r.enabled ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}
                    <IconButton label={`Delete reminder ${r.title}`} onClick={() => deleteReminder(r.id)}><Trash2 size={15} /></IconButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </form>
      </Dialog>

      {live && (
        <ReminderFormDialog open={reminderOpen} onClose={() => setReminderOpen(false)} initial={{ title: `Reminder: ${live.title}`, taskId: live.id, noteId: null, scheduleLocal: live.dueDate ? `${live.dueDate}T${live.dueTime ?? '09:00'}` : undefined, timezone: live.timezone }} />
      )}
      <ConfirmDialog open={confirmDelete} title="Delete this task?" danger confirmLabel="Delete task" message="The task and its linked reminders will be removed. This cannot be undone." onCancel={() => setConfirmDelete(false)} onConfirm={() => { if (live) deleteTask(live.id); setConfirmDelete(false); onClose() }} />
      <ConfirmDialog
        open={restorePrompt}
        title="Restore this task's reminders?"
        message={`Completing the task paused ${live ? pausedReminderCount(live.id) : 0} linked reminder(s). Turn them back on?`}
        confirmLabel="Restore reminders"
        cancelLabel="Keep them off"
        onCancel={() => finishRestore(false)}
        onConfirm={() => finishRestore(true)}
      />
    </>
  )
}
