import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Bell, BellRing, Pencil, Plus, Trash2 } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button, IconButton } from '../../components/ui/Button'
import { Badge, EmptyState, PageHeader } from '../../components/ui/Display'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { Toggle } from '../../components/ui/Form'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { deleteReminder, reminderLink, sendTestNotification, setReminderEnabled } from '../../data/repository'
import { REPEAT_LABEL } from '../../data/schedule'
import { formatInstant } from '../../data/time'
import type { Reminder } from '../../data/types'
import { ReminderFormDialog } from './ReminderFormDialog'
import { TaskFormDialog } from '../tasks/TaskFormDialog'
import { serverNotifications } from '../../lib/inbox'

export function RemindersPage() {
  const ws = useWorkspace()
  const toast = useToast()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const live = serverNotifications()
  const focus = params.get('focus')
  const [editing, setEditing] = useState<Reminder | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<Reminder | null>(null)
  // The linked task opens as a window on this page (the URL stays /reminders); it is the same Task Details component as on Tasks.
  const [taskId, setTaskId] = useState<string | null>(null)
  const viewTask = taskId ? ws.tasks.find((t) => t.id === taskId) ?? null : null

  useEffect(() => {
    if (focus) document.getElementById(`rem-${focus}`)?.scrollIntoView({ block: 'center' })
  }, [focus])

  const sorted = [...ws.reminders].sort((a, b) => (a.nextFireAt ?? 'z').localeCompare(b.nextFireAt ?? 'z'))

  const test = async () => {
    sendTestNotification()
    let extra = ''
    if ('Notification' in window) {
      if (Notification.permission === 'default') await Notification.requestPermission()
      if (Notification.permission === 'granted') {
        try { new Notification('[Demo] Manolipi local test', { body: 'Simulated local test notification.' }); extra = ' A browser notification was also shown.' } catch { /* blocked */ }
      }
    }
    toast(`Local test notification added to your inbox.${extra}`)
  }

  const status = (r: Reminder) => {
    if (r.disabledByTask) return <Badge tone="amber" title="Paused automatically because its task was completed">Paused · task completed</Badge>
    if (!r.enabled) return <Badge>Off</Badge>
    if (!r.nextFireAt) return <Badge tone="neutral">{r.repeat === 'none' ? 'Fired' : 'Finished'}</Badge>
    // Due time passed but the scheduler has not processed it yet (it runs every minute): say so instead of "Scheduled".
    if (live && Date.parse(r.nextFireAt) < Date.now() - 2 * 60_000) return <Badge tone="amber" title="The scheduled time has passed and the reminder is waiting to be processed">Due · processing</Badge>
    return <Badge tone="green">Scheduled</Badge>
  }

  return (
    <Page>
      <PageHeader
        title="Reminders"
        subtitle="One-time and recurring rules with a time zone and channel."
        actions={<>{live
          ? <Button icon={<BellRing size={16} />} onClick={() => navigate('/settings#notifications')}>Test notifications</Button>
          : <Button icon={<BellRing size={16} />} onClick={test}>Send local test notification</Button>}<Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New reminder</Button></>}
      />

      {sorted.length === 0 ? (
        <div className="rounded-xl border border-line"><EmptyState icon={<Bell size={24} />} message="No reminders yet. Create one, or link a reminder to a task." action={<Button variant="primary" onClick={() => setCreating(true)}>New reminder</Button>} /></div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {sorted.map((r) => (
            <li key={r.id} id={`rem-${r.id}`} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${focus === r.id ? 'bg-blush' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.title}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {r.nextFireAt ? `Next: ${formatInstant(r.nextFireAt, r.timezone)}` : 'No upcoming occurrence'} · {REPEAT_LABEL[r.repeat]} · {r.timezone} · {live ? 'In-app notification' : r.channel === 'in_app' ? 'In-app (simulated)' : 'Browser (demo)'}
                </p>
                <p className="mt-0.5 text-xs">
                  {status(r)}{' '}
                  {r.taskId && ws.tasks.some((t) => t.id === r.taskId) && <button type="button" onClick={() => setTaskId(r.taskId)} className="ml-1 cursor-pointer text-primary hover:underline">Open linked task</button>}
                  {!r.taskId && (r.noteId || r.eventId) && <Link to={reminderLink(r)} className="ml-1 text-primary hover:underline">Open linked {r.noteId ? 'note' : 'event'}</Link>}
                </p>
                {r.taskId && ws.tasks.find((t) => t.id === r.taskId) && (() => { const t = ws.tasks.find((x) => x.id === r.taskId)!; return <p className="mt-0.5 text-xs text-muted">Task: {t.title} · {t.status === 'completed' ? 'completed' : t.dueDate ? `due ${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}` : 'no due date'}</p> })()}
              </div>
              <div className="w-28"><Toggle checked={r.enabled} onChange={(v) => setReminderEnabled(r.id, v)} label="Enabled" /></div>
              <IconButton label={`Edit reminder ${r.title}`} onClick={() => setEditing(r)}><Pencil size={16} /></IconButton>
              <IconButton label={`Delete reminder ${r.title}`} onClick={() => setDeleting(r)}><Trash2 size={16} /></IconButton>
            </li>
          ))}
        </ul>
      )}

      <TaskFormDialog open={!!viewTask} task={viewTask} onClose={() => setTaskId(null)} />
      <ReminderFormDialog open={creating} onClose={() => setCreating(false)} />
      <ReminderFormDialog open={!!editing} onClose={() => setEditing(null)} initial={editing ?? undefined} />
      <ConfirmDialog open={!!deleting} danger title="Delete reminder?" confirmLabel="Delete" message={`“${deleting?.title}” will be removed.`} onCancel={() => setDeleting(null)} onConfirm={() => { if (deleting) deleteReminder(deleting.id); setDeleting(null) }} />
    </Page>
  )
}
