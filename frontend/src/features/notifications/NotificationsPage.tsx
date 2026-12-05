import { Link } from 'react-router-dom'
import { BellOff, Inbox } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { Badge, Banner, EmptyState, PageHeader } from '../../components/ui/Display'
import { Menu } from '../../components/ui/Menu'
import { useWorkspace } from '../../data/hooks'
import { clearDismissedNotifications, dismissNotification, markAllNotificationsSeen, markNotificationSeen, snoozeNotification } from '../../data/repository'
import { formatInstant, relativeTime } from '../../data/time'
import type { AppNotification } from '../../data/types'

const DELIVERY: Record<AppNotification['delivery'], string> = {
  simulated_in_app: 'Delivery: simulated in-app',
  simulated_browser: 'Delivery: simulated browser',
  local_test: 'Local test',
}

export function NotificationsPage() {
  const ws = useWorkspace()
  const tz = ws.profile.timezone
  const active = ws.notifications.filter((n) => n.state !== 'dismissed')
  const snoozedCount = active.filter((n) => n.state === 'snoozed').length
  const dismissed = ws.notifications.length - active.length

  return (
    <Page>
      <PageHeader
        title="Notifications"
        subtitle="Your inbox of reminders. Delivery is tracked separately from whether you have seen it."
        actions={<><Button onClick={markAllNotificationsSeen}>Mark all seen</Button>{dismissed > 0 && <Button variant="ghost" onClick={clearDismissedNotifications}>Clear {dismissed} dismissed</Button>}</>}
      />
      <div className="mb-5"><Banner tone="blush">Notifications here are <strong>simulated</strong> and appear only while MindFlow is open. Provider acceptance and real device delivery are not measured in this phase.</Banner></div>

      {active.length === 0 ? (
        <div className="rounded-xl border border-line"><EmptyState icon={<Inbox size={24} />} message="Nothing here. Create a reminder or send a local test notification from the Reminders page." action={<Link to="/reminders" className="text-sm font-medium text-primary hover:underline">Go to Reminders</Link>} /></div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {active.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 px-4 py-3 ${n.seenAt ? '' : 'bg-blush/50'}`}>
              <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.seenAt ? 'bg-transparent' : 'bg-primary'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{n.title} {!n.seenAt && <span className="sr-only">(unseen)</span>}</p>
                <p className="text-sm text-muted">{n.body}</p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>{formatInstant(n.firedAt, tz)} ({relativeTime(n.firedAt)})</span>
                  <Badge tone={n.kind === 'test' ? 'blush' : 'neutral'}>{DELIVERY[n.delivery]}</Badge>
                  <Badge tone={n.seenAt ? 'green' : 'amber'}>{n.seenAt ? 'Seen' : 'Not seen'}</Badge>
                  {n.state === 'snoozed' && n.snoozeUntil && <Badge tone="blue">Snoozed until {formatInstant(n.snoozeUntil, tz)}</Badge>}
                  {n.snoozeParentId && <Badge>From snooze</Badge>}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {n.link && <Link to={n.link} onClick={() => markNotificationSeen(n.id)} className="inline-flex h-8 items-center rounded-md border border-line-strong px-2.5 text-sm hover:bg-hover">Open</Link>}
                  {!n.seenAt && <Button size="sm" onClick={() => markNotificationSeen(n.id)}>Mark seen</Button>}
                  {n.state === 'delivered' && (
                    <Menu text align="left" label={`Snooze ${n.title}`} trigger={<span className="flex items-center gap-1 px-2 text-sm"><BellOff size={14} />Snooze</span>} items={[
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
      {snoozedCount > 0 && <p className="mt-3 text-xs text-muted">Snoozing creates a new linked occurrence later; the reminder's base schedule does not move.</p>}
    </Page>
  )
}
