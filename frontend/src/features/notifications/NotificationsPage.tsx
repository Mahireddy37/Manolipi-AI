import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BellOff, Inbox } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { Badge, Banner, EmptyState, PageHeader } from '../../components/ui/Display'
import { Dialog } from '../../components/ui/Dialog'
import { Menu } from '../../components/ui/Menu'
import { useWorkspace } from '../../data/hooks'
import { clearDismissedNotifications, dismissNotification, markAllNotificationsSeen, markNotificationSeen, snoozeNotification } from '../../data/repository'
import { REPEAT_LABEL } from '../../data/schedule'
import { formatInstant, relativeTime } from '../../data/time'
import { taskIdFromLink } from '../../data/selectors'
import { TaskFormDialog } from '../tasks/TaskFormDialog'
import { ReminderFormDialog } from '../reminders/ReminderFormDialog'
import type { AppNotification, WorkspaceState } from '../../data/types'
import { serverNotifications } from '../../lib/inbox'
import { pushState, type PushState } from '../../lib/push'

const DELIVERY: Record<Exclude<AppNotification['delivery'], 'server'>, string> = {
  simulated_in_app: 'Delivery: simulated in-app',
  simulated_browser: 'Delivery: simulated browser',
  local_test: 'Local test',
}

/**
 * What is actually known about delivery. Only a receipt from the device's service worker counts as "shown on a device";
 * acceptance by the push service is reported as just that.
 */
export function deliveryOf(n: AppNotification): { label: string; tone: 'green' | 'blue' | 'amber' | 'neutral' | 'blush' } {
  if (n.delivery !== 'server') return { label: DELIVERY[n.delivery], tone: n.kind === 'test' ? 'blush' : 'neutral' }
  if (n.deviceReceipt === 'shown') return { label: 'Shown on your device', tone: 'green' }
  if (n.deviceReceipt === 'app_open') return { label: 'Received while the app was open', tone: 'green' }
  switch (n.push) {
    case 'pending': return Date.now() - Date.parse(n.firedAt) > 10 * 60_000
      ? { label: 'Device delivery delayed · shown here', tone: 'amber' }
      : { label: 'Sending to your devices…', tone: 'blue' }
    case 'accepted': return { label: 'Sent · device has not confirmed yet', tone: 'blue' }
    case 'no_subscription': return { label: 'In-app only · no device has notifications on', tone: 'neutral' }
    case 'failed': return { label: 'Device notification failed', tone: 'amber' }
    default: return { label: 'In-app', tone: 'neutral' }
  }
}

const KIND: Record<AppNotification['kind'], string> = { reminder: 'Reminder', test: 'Local test', system: 'System' }
const CATEGORY: Record<NonNullable<AppNotification['category']>, string> = { reminder: 'Reminder', task_due: 'Task due', task_overdue: 'Overdue task', event_start: 'Event', test: 'Test', system: 'System' }
const typeOf = (n: AppNotification) => (n.delivery === 'server' && n.category ? CATEGORY[n.category] : KIND[n.kind])
const STATE: Record<AppNotification['state'], string> = { delivered: 'Delivered', snoozed: 'Snoozed', dismissed: 'Dismissed' }

/** Full details of one notification, shown in place (no navigation). Reads the live record so changes appear immediately. */
function NotificationModal({ n, ws, onClose }: { n: AppNotification | null; ws: WorkspaceState; onClose: () => void }) {
  const tz = ws.profile.timezone
  const row = (label: string, value: ReactNode) => (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>
  )
  const reminder = n?.reminderId ? ws.reminders.find((r) => r.id === n.reminderId) : undefined
  const about = reminder
    ? (reminder.taskId && ws.tasks.find((t) => t.id === reminder.taskId) && `Task: ${ws.tasks.find((t) => t.id === reminder.taskId)!.title}`)
      || (reminder.noteId && ws.notes.find((x) => x.id === reminder.noteId) && `Note: ${ws.notes.find((x) => x.id === reminder.noteId)!.title || 'Untitled'}`)
      || (reminder.eventId && ws.events.find((e) => e.id === reminder.eventId) && `Event: ${ws.events.find((e) => e.id === reminder.eventId)!.title}`)
      || null
    : null
  return (
    <Dialog open={!!n} onClose={onClose} width="sm" title={n?.title || 'Notification'} footer={n && <Button onClick={onClose}>Close</Button>}>
      {n && (
        <dl className="divide-y divide-line/60">
          {row('Message', n.body || '—')}
          {row('Date', formatInstant(n.firedAt, tz))}
          {row('Type', <Badge tone={n.kind === 'test' ? 'blush' : 'neutral'}>{typeOf(n)}</Badge>)}
          {row('Status', <span className="flex flex-wrap gap-1.5"><Badge tone="neutral">{STATE[n.state]}</Badge><Badge tone={n.seenAt ? 'green' : 'amber'}>{n.seenAt ? 'Seen' : 'Not seen'}</Badge></span>)}
          {row('Delivery', deliveryOf(n).label.replace(/^Delivery: /, ''))}
          {n.deviceReceiptAt && row('Device confirmed', formatInstant(n.deviceReceiptAt, tz))}
          {n.seenAt && row('Seen at', formatInstant(n.seenAt, tz))}
          {n.state === 'snoozed' && n.snoozeUntil && row('Snoozed until', formatInstant(n.snoozeUntil, tz))}
          {n.occurrenceAt && row('Scheduled for', formatInstant(n.occurrenceAt, tz))}
          {n.snoozeParentId && row('Origin', 'Created by snoozing an earlier notification')}
          {reminder && row('Reminder', `${reminder.title} · ${REPEAT_LABEL[reminder.repeat]}${reminder.enabled ? '' : ' · paused'}`)}
          {about && row('Related to', about)}
        </dl>
      )}
    </Dialog>
  )
}

export function NotificationsPage() {
  const ws = useWorkspace()
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = openId ? ws.notifications.find((x) => x.id === openId) ?? null : null
  // "View task" / "View reminder" open the existing editors as windows on this page; the URL stays /notifications.
  const [taskId, setTaskId] = useState<string | null>(null)
  const [reminderId, setReminderId] = useState<string | null>(null)
  const viewTask = taskId ? ws.tasks.find((t) => t.id === taskId) ?? null : null
  const viewReminder = reminderId ? ws.reminders.find((r) => r.id === reminderId) ?? null : null
  const taskOf = (n: AppNotification) => { const id = taskIdFromLink(n.link); return id && ws.tasks.some((t) => t.id === id) ? id : null }
  // Server notifications do not carry the reminder id; a reminder notification links to its task and shares the reminder's title.
  const reminderOf = (n: AppNotification) => (n.reminderId ? ws.reminders.find((r) => r.id === n.reminderId) : n.category === 'reminder' ? ws.reminders.find((r) => r.title === n.title && (!taskIdFromLink(n.link) || r.taskId === taskIdFromLink(n.link))) : undefined)?.id ?? null
  const open = (n: AppNotification) => { setOpenId(n.id); if (!n.seenAt) markNotificationSeen(n.id) }
  const tz = ws.profile.timezone
  const active = ws.notifications.filter((n) => n.state !== 'dismissed')
  const snoozedCount = active.filter((n) => n.state === 'snoozed').length
  const dismissed = ws.notifications.length - active.length
  const live = serverNotifications()
  const [push, setPush] = useState<PushState | null>(null)
  useEffect(() => { if (live) void pushState().then(setPush).catch(() => setPush(null)) }, [live])

  return (
    <Page>
      <PageHeader
        title="Notifications"
        subtitle={live ? 'Reminders, due and overdue tasks, and upcoming events. Delivery is tracked separately from whether you have seen it.' : 'Your inbox of reminders. Delivery is tracked separately from whether you have seen it.'}
        actions={<><Button onClick={markAllNotificationsSeen}>Mark all seen</Button>{dismissed > 0 && <Button variant="ghost" onClick={clearDismissedNotifications}>Clear {dismissed} dismissed</Button>}</>}
      />
      {!live && <div className="mb-5"><Banner tone="blush">Notifications here are <strong>simulated</strong> and appear only while Manolipi is open. Provider acceptance and real device delivery are not measured in this phase.</Banner></div>}
      {live && push === 'denied' && (
        <div className="mb-5"><Banner tone="blue">Browser notification permission denied — new notifications still appear here and as in-app alerts. Allow notifications for this site in your browser settings to also get device alerts.</Banner></div>
      )}

      {active.length === 0 ? (
        <div className="rounded-xl border border-line"><EmptyState icon={<Inbox size={24} />} message={live ? 'Nothing here yet. Reminders, due tasks and upcoming events will appear here.' : 'Nothing here. Create a reminder or send a local test notification from the Reminders page.'} action={<Link to={live ? '/settings' : '/reminders'} className="text-sm font-medium text-primary hover:underline">{live ? 'Notification settings' : 'Go to Reminders'}</Link>} /></div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {active.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 px-4 py-3 ${n.seenAt ? '' : 'bg-blush/50'}`}>
              <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.seenAt ? 'bg-transparent' : 'bg-primary'}`} />
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => open(n)} aria-haspopup="dialog" className="block w-full rounded text-left hover:underline">
                  <span className="block text-sm font-medium">{n.title} {!n.seenAt && <span className="sr-only">(unseen)</span>}</span>
                  <span className="block text-sm font-normal text-muted">{n.body}</span>
                </button>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>{formatInstant(n.firedAt, tz)} ({relativeTime(n.firedAt)})</span>
                  {n.delivery === 'server' && <Badge>{typeOf(n)}</Badge>}
                  <Badge tone={deliveryOf(n).tone}>{deliveryOf(n).label}</Badge>
                  <Badge tone={n.seenAt ? 'green' : 'amber'}>{n.seenAt ? 'Seen' : 'Not seen'}</Badge>
                  {n.state === 'snoozed' && n.snoozeUntil && <Badge tone="blue">Snoozed until {formatInstant(n.snoozeUntil, tz)}</Badge>}
                  {n.snoozeParentId && <Badge>From snooze</Badge>}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {taskOf(n) && <Button size="sm" onClick={() => { setTaskId(taskOf(n)); if (!n.seenAt) markNotificationSeen(n.id) }}>View task</Button>}
                  {reminderOf(n) && <Button size="sm" onClick={() => { setReminderId(reminderOf(n)); if (!n.seenAt) markNotificationSeen(n.id) }}>View reminder</Button>}
                  {!n.seenAt && <Button size="sm" onClick={() => markNotificationSeen(n.id)}>Mark as read</Button>}
                  {n.state === 'delivered' && (n.delivery !== 'server' || n.category === 'reminder') && (
                    <Menu text align="left" label={`Snooze ${n.title}`} trigger={<span className="flex items-center gap-1 px-2 text-sm"><BellOff size={14} />Snooze<span className="sr-only"> {n.title}</span></span>} items={[
                      { label: '10 minutes', onSelect: () => snoozeNotification(n.id, 10) },
                      { label: '1 hour', onSelect: () => snoozeNotification(n.id, 60) },
                      { label: 'Tomorrow (24 h)', onSelect: () => snoozeNotification(n.id, 1440) },
                    ]} />
                  )}
                  <Button size="sm" variant="ghost" onClick={() => dismissNotification(n.id)}>Dismiss</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <TaskFormDialog open={!!viewTask} task={viewTask} onClose={() => setTaskId(null)} />
      <ReminderFormDialog open={!!viewReminder} onClose={() => setReminderId(null)} initial={viewReminder ?? undefined} />
      <NotificationModal n={opened} ws={ws} onClose={() => setOpenId(null)} />
      {snoozedCount > 0 && <p className="mt-3 text-xs text-muted">Snoozing creates a new linked occurrence later; the reminder's base schedule does not move.</p>}
    </Page>
  )
}
