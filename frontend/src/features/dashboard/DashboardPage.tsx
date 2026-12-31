import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle, Bell, CalendarDays, CheckSquare, FileText, Flag, Plus, Sparkles } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { EmptyState, Panel } from '../../components/ui/Display'
import { Skeleton } from '../../components/ui/Skeleton'
import { useFirstLoad } from '../../lib/workspaceSync'
import { useToast } from '../../components/ui/Toast'
import { useNow, useWorkspace } from '../../data/hooks'
import { createNote, createTask, reminderLink } from '../../data/repository'
import { docFromLines } from '../../data/editorDoc'
import { completionStats, eventStartMs, isOverdue, noteLink, taskLink } from '../../data/selectors'
import { addDays, formatDate, formatInstant, formatTime, relativeTime, todayIn, wallClock } from '../../data/time'
import { localName, useHolidays } from '../../data/holidays'
import { buildItems } from '../calendar/calendarItems'
import { EventFormDialog } from '../calendar/EventFormDialog'
import { TaskRow } from '../tasks/TaskRow'
import { useTaskStatusChange } from '../tasks/useTaskToggle'
import { TaskFormDialog } from '../tasks/TaskFormDialog'
import { useSearchParams } from 'react-router-dom'

const Row = ({ to, icon, children, meta }: { to: string; icon: ReactNode; children: ReactNode; meta?: ReactNode }) => (
  <li>
    <Link to={to} className="flex items-center gap-2.5 px-4 py-2.5 text-sm hover:bg-hover">
      <span className="text-muted" aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {meta && <span className="shrink-0 text-xs text-muted">{meta}</span>}
    </Link>
  </li>
)

export function DashboardPage() {
  const ws = useWorkspace()
  const now = useNow(30000)
  const toast = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [capture, setCapture] = useState('')
  const [eventOpen, setEventOpen] = useState(false)
  const { toggle, dialog } = useTaskStatusChange()
  const firstLoad = useFirstLoad()
  const tz = ws.profile.timezone
  const today = todayIn(tz, now)
  const openId = params.get('task')
  const openTask = openId ? ws.tasks.find((t) => t.id === openId) ?? null : null

  const upcomingEvents = useMemo(
    () => ws.events.filter((e) => e.startDate >= addDays(today, -1) && e.startDate <= addDays(today, 7) && eventStartMs(e) >= now - 3600_000 * 24 && (e.allDay ? e.endDate >= today : eventStartMs(e) >= now - 3600_000)).sort((a, b) => eventStartMs(a) - eventStartMs(b)),
    [ws.events, today, now],
  )
  const agenda = useMemo(() => buildItems(ws, today, addDays(today, 1), tz).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMin - b.startMin), [ws, today, tz])
  const overdue = useMemo(() => ws.tasks.filter((t) => isOverdue(t, now)), [ws.tasks, now])
  const reminders = useMemo(() => ws.reminders.filter((r) => r.enabled && r.nextFireAt && Date.parse(r.nextFireAt) >= now).sort((a, b) => a.nextFireAt!.localeCompare(b.nextFireAt!)).slice(0, 5), [ws.reminders, now])
  const recent = useMemo(() => ws.notes.filter((n) => !n.deletedAt && !n.archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5), [ws.notes])
  const open = ws.tasks.filter((t) => t.status !== 'completed').length
  const cohort = useMemo(() => ws.tasks.filter((t) => Date.parse(t.createdAt) >= now - 30 * 86400000), [ws.tasks, now])
  const stats = completionStats(cohort)

  const todayStr = todayIn(tz, now)
  const { holidays: allHolidays, prefs: holidayPrefs, loading: holidaysLoading } = useHolidays([Number(todayStr.slice(0, 4)), Number(addDays(todayStr, 60).slice(0, 4))])
  const holidayLang = holidayPrefs.lang
  const upcomingHolidays = useMemo(() => allHolidays.filter((h) => h.date >= todayStr && h.date <= addDays(todayStr, 60)).slice(0, 6), [allHolidays, todayStr])
  const hour = Number(wallClock(now, tz).time.slice(0, 2))
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  const saveNote = () => {
    const t = capture.trim()
    if (!t) return
    const first = t.split('\n')[0].slice(0, 60)
    const n = createNote({ title: first, doc: docFromLines(t.split('\n'), 'qc'), tags: ['quick-capture'] })
    setCapture('')
    toast('Saved as a note')
    navigate(noteLink(n.id))
  }
  const saveTask = () => {
    const t = capture.trim()
    if (!t) return
    createTask({ title: t.split('\n')[0].slice(0, 140), description: t.includes('\n') ? t : '' })
    setCapture('')
    toast('Task added — see it under Tasks → All')
  }

  return (
    <Page wide>
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight">{greeting}, {ws.profile.name.split(' ')[0] || 'there'}</h1>
        <p className="mt-0.5 text-sm text-muted">{formatDate(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · {tz}</p>
      </header>

      <section aria-label="Quick capture" className="mb-8">
        <form onSubmit={(e) => { e.preventDefault(); saveNote() }} className="rounded-xl bg-surface p-3">
          <label htmlFor="quick-capture" className="sr-only">Quick capture</label>
          <textarea id="quick-capture" style={{ outline: 'none', boxShadow: 'none', border: '0' }} rows={2} value={capture} onChange={(e) => setCapture(e.target.value)} placeholder="Quick capture — jot a thought, a to-do, or “remind me tomorrow at 10 AM…”" className="w-full resize-none bg-transparent px-1 text-[0.95rem] placeholder:text-faint focus:outline-none" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={!capture.trim()} icon={<FileText size={14} />}>Save as note</Button>
            <Button size="sm" disabled={!capture.trim()} icon={<CheckSquare size={14} />} onClick={saveTask}>Add task</Button>
            <Button size="sm" disabled={!capture.trim() || !ws.settings.aiEnabled} icon={<Sparkles size={14} />} onClick={() => navigate('/assistant', { state: { prompt: capture.trim() } })}>Extract with AI</Button>
          </div>
        </form>
      </section>

      {/* Same pattern as the reference: label above a wide bordered panel with a centred empty state. */}
      <Panel
        className="mb-8"
        title="Upcoming events"
        icon={<CalendarDays size={16} aria-hidden="true" />}
        actions={upcomingEvents.length > 0 ? <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEventOpen(true)}>New event</Button> : undefined}
      >
        {upcomingEvents.length === 0 && firstLoad ? <Skeleton className="min-h-72 p-5" /> : upcomingEvents.length === 0 ? (
          <div className="flex min-h-72 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <CalendarDays size={56} strokeWidth={1.1} className="text-faint" aria-hidden="true" />
            <p className="text-sm text-muted">No upcoming events in the next 7 days</p>
            <button type="button" onClick={() => setEventOpen(true)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-primary hover:bg-primary-soft"><Plus size={15} aria-hidden="true" />New event</button>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {upcomingEvents.map((e) => {
              const w = wallClock(eventStartMs(e), tz)
              return (
                <li key={e.id}>
                  <Link to={`/calendar?view=day&date=${e.allDay ? e.startDate : w.date}`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-hover">
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-blush text-blush-ink"><span className="text-[0.65rem] uppercase leading-none">{formatDate(e.allDay ? e.startDate : w.date, { month: 'short' })}</span><span className="text-base font-semibold leading-tight">{Number((e.allDay ? e.startDate : w.date).slice(8))}</span></span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{e.title}</span><span className="text-xs text-muted">{e.allDay ? 'All day' : `${formatTime(w.time)} · ${tz}`}{e.description ? ` · ${e.description.slice(0, 60)}` : ''}</span></span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <Panel className="mb-8" title="Upcoming holidays & festivals" icon={<Flag size={16} aria-hidden="true" />}>
        {upcomingHolidays.length === 0 && holidaysLoading ? <Skeleton rows={2} /> : upcomingHolidays.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">No holidays or festivals in the next 60 days for the selected region.</p>
        ) : (
          <ul className="divide-y divide-line">
            {upcomingHolidays.map((h) => (
              <li key={h.id}>
                <Link to={`/calendar?view=day&date=${h.date}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-hover">
                  <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg border ${h.category === 'public_holiday' ? 'border-success/30 bg-success-soft' : 'border-festival-border bg-festival-soft'}`}><span className="text-[0.6rem] uppercase leading-none text-muted">{formatDate(h.date, { month: 'short' })}</span><span className="text-sm font-semibold leading-tight">{Number(h.date.slice(8))}</span></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{localName(h, holidayLang)}</span><span className="text-xs text-muted">{formatDate(h.date, { weekday: 'long' })} · {h.category === 'public_holiday' ? 'Public holiday' : 'Festival'}{h.status === 'tentative' ? ' · tentative' : ''}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel title="Today's agenda" icon={<CalendarDays size={16} aria-hidden="true" />}>
          {agenda.length === 0 ? <EmptyState compact icon={<CalendarDays size={22} />} message="No activities scheduled yet." /> : (
            <ul className="divide-y divide-line">
              {agenda.map((it) => (
                <Row key={it.key} icon={it.kind === 'event' ? <CalendarDays size={15} /> : it.kind === 'task' ? <CheckSquare size={15} /> : <Bell size={15} />}
                  to={it.kind === 'event' ? `/calendar?view=day&date=${it.date}` : it.kind === 'task' ? taskLink(it.id) : `/reminders?focus=${it.id}`}
                  meta={it.allDay ? 'All day' : it.timeLabel ? formatTime(it.timeLabel) : undefined}>
                  <span className={it.done ? 'text-faint line-through' : ''}>{it.title}</span> <span className="text-xs text-muted">· {it.kind}</span>
                </Row>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Overdue tasks" icon={<AlertCircle size={16} aria-hidden="true" />} actions={<Link to="/tasks/overdue" className="text-xs text-primary hover:underline">View all</Link>}>
          {overdue.length === 0 ? <EmptyState compact icon={<CheckSquare size={22} />} message="No overdue tasks." /> : (
            <ul className="divide-y divide-line">{overdue.slice(0, 5).map((t) => <TaskRow key={t.id} task={t} now={now} compact onToggle={toggle} onOpen={(x) => setParams({ task: x.id })} />)}</ul>
          )}
        </Panel>

        <Panel title="Upcoming reminders" icon={<Bell size={16} aria-hidden="true" />} actions={<Link to="/reminders" className="text-xs text-primary hover:underline">Manage</Link>}>
          {reminders.length === 0 ? <EmptyState compact icon={<Bell size={22} />} message="No upcoming reminders." action={<Link to="/reminders" className="text-sm font-medium text-primary hover:underline">Create a reminder</Link>} /> : (
            <ul className="divide-y divide-line">{reminders.map((r) => <Row key={r.id} to={r.taskId ? `/?task=${r.taskId}` : reminderLink(r)} icon={<Bell size={15} />} meta={formatInstant(r.nextFireAt!, tz)}>{r.title}</Row>)}</ul>
          )}
        </Panel>

        <Panel title="Recent notes" icon={<FileText size={16} aria-hidden="true" />} actions={<Link to="/notes" className="text-xs text-primary hover:underline">All notes</Link>}>
          {recent.length === 0 ? <EmptyState compact icon={<FileText size={22} />} message="No notes yet." /> : (
            <ul className="divide-y divide-line">{recent.map((n) => <Row key={n.id} to={noteLink(n.id)} icon={<FileText size={15} />} meta={relativeTime(n.updatedAt, now)}>{n.title || 'Untitled'}</Row>)}</ul>
          )}
        </Panel>

        <Panel title="Progress" icon={<CheckSquare size={16} aria-hidden="true" />}>
          <div className="grid grid-cols-3 divide-x divide-line text-center">
            <Link to="/tasks/all" className="px-2 py-4 hover:bg-hover"><span className="block text-2xl font-semibold">{open}</span><span className="text-xs text-muted">Open</span></Link>
            <Link to="/tasks/completed" className="px-2 py-4 hover:bg-hover"><span className="block text-2xl font-semibold">{ws.tasks.length - open}</span><span className="text-xs text-muted">Completed</span></Link>
            <Link to="/tasks/overdue" className="px-2 py-4 hover:bg-hover"><span className={`block text-2xl font-semibold ${overdue.length ? 'text-danger' : ''}`}>{overdue.length}</span><span className="text-xs text-muted">Overdue</span></Link>
          </div>
          <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
            Completion rate (tasks created in the last 30 days): {stats.rate === null ? 'not applicable — no tasks in this range' : `${stats.rate}% · ${stats.done} of ${stats.total}`}
          </p>
        </Panel>

        <Panel title="Ask AI" icon={<Sparkles size={16} aria-hidden="true" />}>
          <div className="space-y-3 p-4 text-sm">
            <p className="text-muted">Ask about your notes or describe tasks to create. Suggestions are always previewed before anything is saved.</p>
            <form onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get('q') as string; if (q.trim()) navigate('/assistant', { state: { prompt: q } }) }} className="flex gap-2">
              <label htmlFor="dash-ai" className="sr-only">Ask the assistant</label>
              <input id="dash-ai" name="q" placeholder="What is due today?" disabled={!ws.settings.aiEnabled} className="h-9 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2.5 text-sm placeholder:text-faint" />
              <Button type="submit" variant="primary" disabled={!ws.settings.aiEnabled}>Ask</Button>
            </form>
          </div>
        </Panel>
      </div>

      <EventFormDialog open={eventOpen} onClose={() => setEventOpen(false)} defaultDate={today} />
      <TaskFormDialog open={!!openTask} task={openTask} onClose={() => setParams({}, { replace: true })} />
      {dialog}
    </Page>
  )
}
