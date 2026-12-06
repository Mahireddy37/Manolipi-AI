import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Bell, CalendarDays, Check, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, Flag, Plus, Search, Sparkles, X } from 'lucide-react'
import { Button, IconButton } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Badge } from '../../components/ui/Display'
import { CATEGORY_LABEL, STATUS_LABEL, localName, regionName, setHolidayPrefs, useHolidays, type Holiday, type HolidayLang } from '../../data/holidays'
import { useNow, useWorkspace } from '../../data/hooks'
import { saveEvent, saveReminder, updateTask } from '../../data/repository'
import { eventEndMs, eventStartMs } from '../../data/selectors'
import { addDays, addMonthsClamped, daysBetween, formatDate, formatTime, pad, startOfWeek, todayIn, wallClock, weekday, zonedToMs } from '../../data/time'
import type { CalendarEvent, Reminder, Task } from '../../data/types'
import { buildItems, type CalItem, type ItemKind } from './calendarItems'
import { EventFormDialog } from './EventFormDialog'
import { ReminderFormDialog, type ReminderDraft } from '../reminders/ReminderFormDialog'
import { TaskFormDialog, type TaskDraft } from '../tasks/TaskFormDialog'

type View = 'month' | 'week' | 'day' | 'agenda'
const VIEWS: View[] = ['month', 'week', 'day', 'agenda']
const HOUR = 48 // px per hour in time grids
const AGENDA_DAYS = 30
const STORE = 'mindflow.calendar.v1'

const kindStyle: Record<ItemKind, string> = {
  event: 'bg-primary-soft text-ink border-primary/30',
  task: 'bg-blush text-blush-ink border-blush-strong',
  reminder: 'bg-warning-soft text-ink border-line-strong',
  holiday: 'bg-success-soft text-ink border-success/30',
  festival: 'bg-festival-soft text-ink border-festival-border',
}
const KIND_LABEL: Record<ItemKind, string> = { event: 'Event', task: 'Task', reminder: 'Reminder', holiday: 'Public holiday', festival: 'Festival' }
const KindIcon = ({ kind, size = 12 }: { kind: ItemKind; size?: number }) =>
  kind === 'event' ? <CalendarDays size={size} aria-label="Event" /> : kind === 'task' ? <CheckSquare size={size} aria-label="Task" /> : kind === 'holiday' ? <Flag size={size} aria-label="Public holiday" /> : kind === 'festival' ? <Sparkles size={size} aria-label="Festival" /> : <Bell size={size} aria-label="Reminder" />

interface Stored { view?: View; date?: string; hidden?: ItemKind[] }
const readStore = (): Stored => { try { return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Stored } catch { return {} } }
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`

type Create = { kind: ItemKind; date: string; time: string | null }
type Tip = { it: CalItem; x: number; y: number; note?: string }

export function CalendarPage() {
  // Hide the page scrollbar on this screen (scrolling with the wheel / trackpad still works).
  useEffect(() => {
    document.documentElement.classList.add('no-scrollbar')
    return () => document.documentElement.classList.remove('no-scrollbar')
  }, [])
  const ws = useWorkspace()
  const now = useNow(30000)
  const [params, setParams] = useSearchParams()
  const stored = useMemo(readStore, [])
  const tz = ws.profile.timezone
  const today = todayIn(tz, now)
  const pView = params.get('view') as View | null
  const view: View = pView && VIEWS.includes(pView) ? pView : stored.view && VIEWS.includes(stored.view) ? stored.view : 'month'
  const pDate = params.get('date') ?? ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(pDate) ? pDate : stored.date && /^\d{4}-\d{2}-\d{2}$/.test(stored.date) ? stored.date : today

  const [hidden, setHidden] = useState<ItemKind[]>(stored.hidden ?? [])
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [openTask, setOpenTask] = useState<Task | null>(null)
  const [openReminder, setOpenReminder] = useState<Reminder | null>(null)
  const [create, setCreate] = useState<{ c: Create; taskDraft: TaskDraft; reminderInit: ReminderDraft } | null>(null)
  const [quick, setQuick] = useState<{ x: number; y: number; date: string; time: string | null } | null>(null)
  const [more, setMore] = useState<string | null>(null)
  const [openHoliday, setOpenHoliday] = useState<Holiday | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const drag = useRef<CalItem | null>(null)

  const set = (v: View, d: string) => setParams({ view: v, date: d }, { replace: true })
  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ view, date, hidden })) }, [view, date, hidden])

  const range = useMemo(() => {
    if (view === 'month') {
      const start = startOfWeek(`${date.slice(0, 8)}01`)
      return { from: start, to: addDays(start, 42) }
    }
    if (view === 'week') { const s = startOfWeek(date); return { from: s, to: addDays(s, 7) } }
    if (view === 'agenda') return { from: date, to: addDays(date, AGENDA_DAYS) }
    return { from: date, to: addDays(date, 1) }
  }, [view, date])

  const years = useMemo(() => [...new Set([Number(range.from.slice(0, 4)), Number(addDays(range.to, -1).slice(0, 4))])], [range])
  const { holidays, prefs } = useHolidays(years)
  const holidayById = useMemo(() => new Map(holidays.map((h) => [h.id, h])), [holidays])
  const allItems = useMemo(() => buildItems(ws, range.from, range.to, tz, now, holidays, prefs.lang), [ws, range, tz, now, holidays, prefs.lang])
  const items = useMemo(() => allItems.filter((i) => !hidden.includes(i.kind)), [allItems, hidden])
  // Overlapping timed events on the same day are flagged as conflicts.
  const conflicts = useMemo(() => {
    const m = new Map<string, string[]>()
    const ev = items.filter((i) => i.kind === 'event' && !i.allDay)
    for (const a of ev) for (const b of ev) if (a.key !== b.key && a.date === b.date && a.startMin < b.endMin && b.startMin < a.endMin) m.set(a.key, [...(m.get(a.key) ?? []), b.title])
    return m
  }, [items])

  const step = (dir: 1 | -1) => {
    if (view === 'month') set(view, addMonthsClamped(`${date.slice(0, 8)}01`, dir))
    else set(view, addDays(date, dir * (view === 'week' ? 7 : view === 'agenda' ? AGENDA_DAYS : 1)))
  }
  const title =
    view === 'month' ? formatDate(date, { month: 'long', year: 'numeric' })
    : view === 'week' ? `${formatDate(startOfWeek(date), { month: 'short', day: 'numeric' })} – ${formatDate(addDays(startOfWeek(date), 6), { month: 'short', day: 'numeric', year: 'numeric' })}`
    : view === 'agenda' ? `${formatDate(date, { month: 'short', day: 'numeric' })} – ${formatDate(addDays(date, AGENDA_DAYS - 1), { month: 'short', day: 'numeric', year: 'numeric' })}`
    : formatDate(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

  const open = (it: CalItem) => {
    setTip(null)
    if (it.kind === 'holiday' || it.kind === 'festival') setOpenHoliday(holidayById.get(it.id) ?? null)
    else if (it.kind === 'event') setEditing(ws.events.find((e) => e.id === it.id) ?? null)
    else if (it.kind === 'task') setOpenTask(ws.tasks.find((t) => t.id === it.id) ?? null)
    else setOpenReminder(ws.reminders.find((r) => r.id === it.id) ?? null)
  }

  const startCreate = (kind: ItemKind, d: string, time: string | null, reminderTitle = '') => {
    setQuick(null)
    setCreate({
      c: { kind, date: d, time },
      taskDraft: { title: '', dueDate: d, dueTime: time },
      reminderInit: { title: reminderTitle, scheduleLocal: `${d}T${time ?? '09:00'}`, timezone: tz },
    })
  }

  const toggleKind = (k: ItemKind) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))

  /** Drag-and-drop rescheduling: updates the same records the other pages use (and so syncs to the database). */
  const moveItem = (it: CalItem, newDate: string, min: number | null) => {
    if (it.kind === 'holiday' || it.kind === 'festival') return // system records are read-only
    if (it.kind === 'task') {
      const t = ws.tasks.find((x) => x.id === it.id)
      if (!t) return
      if (min !== null) updateTask(t.id, { dueDate: newDate, dueTime: hhmm(min), timezone: tz })
      else if (t.dueTime) updateTask(t.id, { dueDate: newDate, dueTime: it.timeLabel ?? t.dueTime, timezone: tz })
      else updateTask(t.id, { dueDate: newDate })
    } else if (it.kind === 'event') {
      const e = ws.events.find((x) => x.id === it.id)
      if (!e) return
      if (e.allDay) {
        const delta = daysBetween(it.date, newDate)
        saveEvent({ ...e, startDate: addDays(e.startDate, delta), endDate: addDays(e.endDate, delta) })
      } else {
        const dur = eventEndMs(e) - eventStartMs(e)
        const startAt = min !== null ? hhmm(min) : it.timeLabel ?? e.startTime ?? '09:00'
        const s = zonedToMs(newDate, startAt, tz)
        const en = wallClock(s + dur, tz)
        saveEvent({ ...e, startDate: newDate, startTime: startAt, endDate: en.date, endTime: en.time, timezone: tz })
      }
    } else {
      const r = ws.reminders.find((x) => x.id === it.id)
      if (!r) return
      const time = min !== null ? hhmm(min) : it.timeLabel ?? r.scheduleLocal.slice(11, 16)
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, createdAt, version, nextFireAt, firedOnce, disabledByTask, ...rest } = r
      saveReminder({ ...rest, id, scheduleLocal: `${newDate}T${time}`, timezone: tz })
    }
  }

  const days = view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i)) : [date]
  const onTip = (it: CalItem | null, el?: HTMLElement) => {
    if (!it || !el) return setTip(null)
    const r = el.getBoundingClientRect()
    const c = conflicts.get(it.key)
    setTip({ it, x: r.left + r.width / 2, y: r.bottom + 6, note: c ? `Overlaps with ${c.join(', ')}` : undefined })
  }
  const grid = { items, today, onOpen: open, onTip, onQuick: (x: number, y: number, d: string, t: string | null) => setQuick({ x, y, date: d, time: t }), drag, onMove: moveItem, conflicts }

  return (
    <div className="mx-auto w-full max-w-[96rem] px-3 py-4 md:px-6 md:py-5" onDragEnd={() => { drag.current = null }}>
      {/* toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-1 text-xl font-semibold tracking-tight">Calendar</h1>
        <div className="flex items-center gap-1">
          <IconButton label={`Previous ${view}`} onClick={() => step(-1)}><ChevronLeft size={18} /></IconButton>
          <IconButton label={`Next ${view}`} onClick={() => step(1)}><ChevronRight size={18} /></IconButton>
          <Button size="sm" onClick={() => set(view, today)}>Today</Button>
        </div>
        <h2 className="min-w-0 truncate text-base font-semibold" aria-live="polite">{title}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <CalendarSearch tz={tz} onPick={(kind, id, d) => {
            if (d) set(view, d)
            if (kind === 'event') setEditing(ws.events.find((e) => e.id === id) ?? null)
            else if (kind === 'task') setOpenTask(ws.tasks.find((t) => t.id === id) ?? null)
            else setOpenReminder(ws.reminders.find((r) => r.id === id) ?? null)
          }} />
          <div role="group" aria-label="Calendar view" className="flex rounded-full bg-surface2 p-1">
            {VIEWS.map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => set(v, date)} className={`cursor-pointer rounded-full px-3 py-1 text-sm capitalize transition-all duration-200 ${view === v ? 'bg-surface font-medium text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{v}</button>
            ))}
          </div>
          <CreateMenu onPick={(k) => startCreate(k, view === 'month' || view === 'agenda' ? (date.startsWith(today.slice(0, 7)) ? today : date) : date, null)} />
        </div>
      </div>

      {/* filters */}
      <ul className="mb-2 flex flex-wrap items-center gap-2 text-xs" aria-label="Show or hide">
        {(['event', 'task', 'reminder', 'holiday', 'festival'] as const).map((k) => {
          const on = k === 'holiday' ? prefs.showPublic : k === 'festival' ? prefs.showFestivals : !hidden.includes(k)
          return (
            <li key={k}>
              <button type="button" aria-pressed={on} onClick={() => (k === 'holiday' ? setHolidayPrefs({ showPublic: !prefs.showPublic }) : k === 'festival' ? setHolidayPrefs({ showFestivals: !prefs.showFestivals }) : toggleKind(k))} className={`flex cursor-pointer items-center gap-1.5 rounded-full border py-0.5 pl-1 pr-2.5 transition-all duration-150 ${on ? 'border-line bg-surface text-ink hover:bg-hover' : 'border-transparent bg-surface2 text-faint line-through'}`}>
                <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${on ? kindStyle[k] : 'border-line bg-surface'}`}><KindIcon kind={k} /></span>
                {k === 'holiday' ? 'Public Holidays' : k === 'festival' ? 'Festivals' : `${KIND_LABEL[k]}s`}
              </button>
            </li>
          )
        })}
      </ul>

      {view === 'month' ? (
        <MonthGrid {...grid} from={range.from} month={date.slice(0, 7)} onDay={(d) => set('day', d)} onMore={setMore} />
      ) : view === 'agenda' ? (
        <Agenda {...grid} from={range.from} />
      ) : (
        <TimeGrid {...grid} days={days} onDay={(d) => set('day', d)} nowMs={now} tz={tz} />
      )}

      {quick && <QuickMenu q={quick} onPick={(k) => startCreate(k, quick.date, quick.time)} onClose={() => setQuick(null)} />}
      {tip && <Tooltip tip={tip} />}

      {/* "+N more" popup */}
      <Dialog open={!!more} onClose={() => setMore(null)} title={more ? formatDate(more, { weekday: 'long', month: 'long', day: 'numeric' }) : ''} width="sm">
        <ul className="space-y-1.5">
          {more && items.filter((i) => i.date === more).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMin - b.startMin).map((it) => (
            <li key={it.key}><Chip it={it} onOpen={(i) => { setMore(null); open(i) }} onTip={() => undefined} drag={drag} conflicts={conflicts} block /></li>
          ))}
        </ul>
      </Dialog>

      <HolidayModal holiday={openHoliday} lang={prefs.lang} onClose={() => setOpenHoliday(null)} onRemind={(h) => { setOpenHoliday(null); startCreate('reminder', h.date, '09:00', `${localName(h, prefs.lang)}`) }} />

      {/* create (event / task / reminder) */}
      <EventFormDialog open={create?.c.kind === 'event'} onClose={() => setCreate(null)} defaultDate={create?.c.date} defaultTime={create?.c.time ?? undefined} />
      <TaskFormDialog open={create?.c.kind === 'task'} onClose={() => setCreate(null)} draft={create?.taskDraft} />
      <ReminderFormDialog open={create?.c.kind === 'reminder'} onClose={() => setCreate(null)} initial={create?.reminderInit} />

      {/* details / edit */}
      <EventFormDialog open={!!editing} event={editing} onClose={() => setEditing(null)} />
      <ReminderFormDialog open={!!openReminder} onClose={() => setOpenReminder(null)} initial={openReminder ?? undefined} />
      <TaskFormDialog open={!!openTask} task={openTask} onClose={() => setOpenTask(null)} />
    </div>
  )
}

// ───────────────────────── toolbar pieces ─────────────────────────
function useOutside(ref: React.RefObject<HTMLElement | null>, on: boolean, close: () => void) {
  useEffect(() => {
    if (!on) return
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
}

const menuItem = 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-ink transition-colors hover:bg-hover'

function CreateMenu({ onPick }: { onPick: (k: ItemKind) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, open, () => setOpen(false))
  return (
    <div ref={ref} className="relative">
      <Button variant="primary" icon={<Plus size={16} />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Create <ChevronDown size={14} aria-hidden="true" className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </Button>
      {open && (
        <div role="menu" className="select-menu absolute right-0 z-30 mt-1.5 w-44 rounded-lg border border-line bg-surface p-1 shadow-xl">
          {(['event', 'task', 'reminder'] as const).map((k) => (
            <button key={k} type="button" role="menuitem" className={menuItem} onClick={() => { setOpen(false); onPick(k) }}><KindIcon kind={k} size={15} />{KIND_LABEL[k]}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function QuickMenu({ q, onPick, onClose }: { q: { x: number; y: number; date: string; time: string | null }; onPick: (k: ItemKind) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, true, onClose)
  const left = Math.max(8, Math.min(q.x, window.innerWidth - 200))
  const top = Math.max(8, Math.min(q.y, window.innerHeight - 170))
  return (
    <div ref={ref} role="menu" aria-label="Create on this date" style={{ left, top }} className="select-menu fixed z-40 w-48 rounded-lg border border-line bg-surface p-1 shadow-xl">
      <p className="px-2.5 pb-1 pt-1.5 text-xs text-muted">{formatDate(q.date, { weekday: 'short', month: 'short', day: 'numeric' })}{q.time ? ` · ${formatTime(q.time)}` : ''}</p>
      {(['event', 'task', 'reminder'] as const).map((k) => (
        <button key={k} type="button" role="menuitem" className={menuItem} onClick={() => onPick(k)}><KindIcon kind={k} size={15} />New {k}</button>
      ))}
    </div>
  )
}

function CalendarSearch({ tz, onPick }: { tz: string; onPick: (kind: ItemKind, id: string, date: string | null) => void }) {
  const ws = useWorkspace()
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, focused, () => setFocused(false))
  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const has = (...t: (string | null | undefined)[]) => t.some((x) => x?.toLowerCase().includes(s))
    const out: { kind: ItemKind; id: string; title: string; date: string | null; time: string | null }[] = []
    for (const e of ws.events) if (has(e.title, e.description)) out.push({ kind: 'event', id: e.id, title: e.title, date: e.startDate, time: e.allDay ? null : e.startTime })
    for (const t of ws.tasks) if (has(t.title, t.description, ...t.tags)) out.push({ kind: 'task', id: t.id, title: t.title, date: t.dueDate, time: t.dueTime })
    for (const r of ws.reminders) if (has(r.title)) out.push({ kind: 'reminder', id: r.id, title: r.title, date: r.scheduleLocal.slice(0, 10), time: r.scheduleLocal.slice(11, 16) })
    return out.slice(0, 8)
  }, [q, ws.events, ws.tasks, ws.reminders])
  void tz
  return (
    <div ref={ref} className="relative">
      <div className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-sm focus-within:border-muted">
        <Search size={15} aria-hidden="true" className="text-muted" />
        <label htmlFor="cal-search" className="sr-only">Search the calendar</label>
        <input id="cal-search" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocused(true)} placeholder="Search calendar" className="w-32 bg-transparent text-sm outline-none placeholder:text-faint sm:w-44" />
        {q && <button type="button" aria-label="Clear search" className="cursor-pointer text-muted hover:text-ink" onClick={() => setQ('')}><X size={14} /></button>}
      </div>
      {focused && q.trim() && (
        <div className="select-menu absolute right-0 z-30 mt-1.5 w-72 max-w-[85vw] rounded-lg border border-line bg-surface p-1 shadow-xl">
          {results.length === 0 ? <p className="px-3 py-2 text-sm text-muted">No matches.</p> : results.map((r) => (
            <button key={r.kind + r.id} type="button" className={menuItem} onClick={() => { setFocused(false); setQ(''); onPick(r.kind, r.id, r.date) }}>
              <KindIcon kind={r.kind} size={14} />
              <span className="min-w-0 flex-1 truncate">{r.title}</span>
              <span className="shrink-0 text-xs text-muted">{r.date ? formatDate(r.date, { month: 'short', day: 'numeric' }) : 'No date'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Tooltip({ tip }: { tip: Tip }) {
  const { it } = tip
  const left = Math.max(8, Math.min(tip.x - 130, window.innerWidth - 268))
  return (
    <div role="tooltip" style={{ left, top: Math.min(tip.y, window.innerHeight - 120) }} className="pointer-events-none fixed z-[60] w-64 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-xl">
      <p className="mb-0.5 flex items-center gap-1.5 text-muted"><KindIcon kind={it.kind} />{KIND_LABEL[it.kind]}{it.timeLabel ? ` · ${formatTime(it.timeLabel)}` : it.allDay ? ' · All day' : ''}</p>
      <p className="break-words text-sm font-medium text-ink">{it.title}</p>
      {(it.overdue || it.done || it.priority) && (
        <p className="mt-1 text-muted">
          {it.done ? 'Completed' : it.overdue ? <span className="font-medium text-danger">Overdue</span> : 'Open'}
          {it.priority ? ` · ${it.priority} priority` : ''}
        </p>
      )}
      {tip.note && <p className="mt-1 flex items-center gap-1 text-danger"><AlertTriangle size={12} />{tip.note}</p>}
    </div>
  )
}

// ───────────────────────── holidays & festivals ─────────────────────────
function HolidayModal({ holiday, lang, onClose, onRemind }: { holiday: Holiday | null; lang: HolidayLang; onClose: () => void; onRemind: (h: Holiday) => void }) {
  const h = holiday
  const shown = h ? localName(h, lang) : ''
  const row = (label: string, value: ReactNode) => (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>
  )
  return (
    <Dialog
      open={!!h}
      onClose={onClose}
      width="sm"
      title={shown || 'Holiday'}
      footer={h && (
        <>
          <span className="mr-auto text-xs text-muted">Read-only system record</span>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon={<Bell size={15} />} onClick={() => onRemind(h)}>Remind me</Button>
        </>
      )}
    >
      {h && (
        <dl className="divide-y divide-line/60">
          {row('Date', formatDate(h.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}
          {row('Category', <Badge tone={h.category === 'public_holiday' ? 'green' : 'neutral'}>{CATEGORY_LABEL[h.category]}</Badge>)}
          {row('Applies to', h.state ? regionName(h.state) : 'Nationwide')}
          {shown !== h.name && row('English name', h.name)}
          {h.translations.hi && lang !== 'hi' && row('हिन्दी', h.translations.hi)}
          {h.translations.te && lang !== 'te' && row('తెలుగు', h.translations.te)}
          {h.description && row('About', h.description)}
          {row('Source', (
            <span>
              {h.sourceUrl ? <a href={h.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{h.sourceName}</a> : h.sourceName}
              <span className="mt-0.5 block text-xs text-muted">{STATUS_LABEL[h.status]}</span>
            </span>
          ))}
        </dl>
      )}
    </Dialog>
  )
}

// ───────────────────────── items ─────────────────────────
interface ItemProps {
  onOpen: (i: CalItem) => void
  onTip: (i: CalItem | null, el?: HTMLElement) => void
  drag: React.MutableRefObject<CalItem | null>
  conflicts: Map<string, string[]>
}

function Status({ it, conflict }: { it: CalItem; conflict: boolean }): ReactNode {
  return (
    <>
      {it.done && <Check size={12} aria-label="Completed" className="shrink-0 text-success" />}
      {it.overdue && <AlertTriangle size={12} aria-label="Overdue" className="shrink-0 text-danger" />}
      {conflict && <AlertTriangle size={12} aria-label="Scheduling conflict" className="shrink-0 text-warning" />}
    </>
  )
}

function Chip({ it, onOpen, onTip, drag, conflicts, block }: { it: CalItem; block?: boolean } & ItemProps) {
  const conflict = conflicts.has(it.key)
  return (
    <button
      type="button"
      draggable={it.kind !== 'holiday' && it.kind !== 'festival'}
      onDragStart={(e) => { drag.current = it; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key); onTip(null) }}
      onClick={() => onOpen(it)}
      onMouseEnter={(e) => onTip(it, e.currentTarget)}
      onMouseLeave={() => onTip(null)}
      onFocus={(e) => onTip(it, e.currentTarget)}
      onBlur={() => onTip(null)}
      aria-label={`${KIND_LABEL[it.kind]}: ${it.title}${it.timeLabel ? ` at ${formatTime(it.timeLabel)}` : ''}${it.done ? ', completed' : it.overdue ? ', overdue' : ''}`}
      className={`flex w-full items-center gap-1 rounded-full border px-2 py-0.5 text-left text-xs transition-all duration-150 hover:-translate-y-px hover:shadow-sm ${it.kind === 'holiday' || it.kind === 'festival' ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} ${block ? 'py-1.5 text-sm' : ''} ${kindStyle[it.kind]} ${it.overdue ? 'border-danger/50' : ''} ${it.done ? 'opacity-60' : ''}`}
    >
      <KindIcon kind={it.kind} />
      {it.timeLabel && <span className="shrink-0 opacity-80">{formatTime(it.timeLabel)}</span>}
      <span className={`min-w-0 flex-1 truncate ${it.done ? 'line-through' : ''}`}>{it.title}</span>
      <Status it={it} conflict={conflict} />
    </button>
  )
}

interface GridProps extends ItemProps {
  items: CalItem[]
  today: string
  onQuick: (x: number, y: number, d: string, t: string | null) => void
  onMove: (it: CalItem, date: string, min: number | null) => void
}

const notOnButton = (e: React.MouseEvent) => !(e.target as HTMLElement).closest('button')

function MonthGrid({ items, from, month, today, onOpen, onTip, onDay, onMore, onQuick, drag, onMove, conflicts }: GridProps & { from: string; month: string; onDay: (d: string) => void; onMore: (d: string) => void }) {
  const cells = Array.from({ length: 42 }, (_, i) => addDays(from, i))
  const names = Array.from({ length: 7 }, (_, i) => formatDate(addDays('2026-11-29', i), { weekday: 'short' }))
  const [over, setOver] = useState<string | null>(null)
  // Size the six week rows so the whole month fits in the window without page scrolling.
  const [vh, setVh] = useState(() => window.innerHeight)
  useEffect(() => { const f = () => setVh(window.innerHeight); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const rowH = Math.max(100, Math.floor((vh - 215) / 6))
  const maxChips = Math.max(1, Math.min(5, Math.floor((rowH - 36) / 25)))
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[44rem] overflow-hidden rounded-2xl border border-line shadow-sm" role="grid" aria-label="Month">
        <div className="grid grid-cols-7 border-b border-line/60 bg-surface2/60" role="row">
          {names.map((n) => <div key={n} role="columnheader" className="px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-muted">{n}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) => <div key={w} role="row" className="contents">{cells.slice(w * 7, w * 7 + 7).map((d) => {
            const day = items.filter((i) => i.date === d).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMin - b.startMin)
            const inMonth = d.startsWith(month)
            const shown = day.length > maxChips ? day.slice(0, maxChips - 1 || 1) : day
            return (
              <div
                key={d}
                role="gridcell"
                style={{ height: rowH }}
                onClick={(e) => { if (notOnButton(e)) onQuick(e.clientX, e.clientY, d, null) }}
                onDragOver={(e) => { if (drag.current) { e.preventDefault(); setOver(d) } }}
                onDragLeave={() => setOver((o) => (o === d ? null : o))}
                onDrop={(e) => { e.preventDefault(); setOver(null); if (drag.current) onMove(drag.current, d, null); drag.current = null }}
                className={`cursor-pointer overflow-hidden border-b border-r border-line/60 p-1.5 transition-colors duration-150 ${over === d ? 'bg-primary-soft' : inMonth ? 'bg-surface hover:bg-hover/60' : 'bg-surface2/60'} ${weekday(d) === 6 ? 'border-r-0' : ''}`}
              >
                <button type="button" onClick={() => onDay(d)} aria-label={`Open ${formatDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}`} className={`mb-1 flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full px-1 text-xs ${d === today ? 'bg-primary font-semibold text-white' : inMonth ? 'text-ink hover:bg-hover' : 'text-faint hover:bg-hover'}`}>{Number(d.slice(8))}</button>
                <div className="space-y-0.5">
                  {shown.map((it) => <Chip key={it.key} it={it} onOpen={onOpen} onTip={onTip} drag={drag} conflicts={conflicts} />)}
                  {day.length > shown.length && <button type="button" onClick={() => onMore(d)} className="cursor-pointer rounded px-1 text-xs font-medium text-primary hover:underline">+{day.length - shown.length} more</button>}
                </div>
              </div>
            )
          })}</div>)}
        </div>
      </div>
    </div>
  )
}

function Agenda({ items, from, today, onOpen, onTip, drag, conflicts }: Omit<GridProps, 'onQuick' | 'onMove'> & { from: string }) {
  const groups = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(from, i))
    .map((d) => ({ d, list: items.filter((x) => x.date === d).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMin - b.startMin) }))
    .filter((g) => g.list.length)
  if (!groups.length) return <p className="rounded-2xl border border-line bg-surface px-4 py-10 text-center text-sm text-muted">Nothing scheduled in the next {AGENDA_DAYS} days.</p>
  return (
    <div className="max-h-[calc(100vh-11rem)] overflow-y-auto rounded-2xl border border-line bg-surface shadow-sm">
      {groups.map((g) => (
        <section key={g.d} className="grid grid-cols-[5.5rem_1fr] gap-3 border-b border-line/60 px-4 py-3 last:border-b-0 sm:grid-cols-[8rem_1fr]">
          <div>
            <p className={`text-sm font-semibold ${g.d === today ? 'text-primary' : 'text-ink'}`}>{g.d === today ? 'Today' : formatDate(g.d, { weekday: 'short' })}</p>
            <p className="text-xs text-muted">{formatDate(g.d, { month: 'short', day: 'numeric' })}</p>
          </div>
          <ul className="space-y-1.5">
            {g.list.map((it) => (
              <li key={it.key}><Chip it={it} onOpen={onOpen} onTip={onTip} drag={drag} conflicts={conflicts} block /></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function TimeGrid({ days, items, today, onOpen, onTip, onDay, onQuick, drag, onMove, conflicts, nowMs, tz }: GridProps & { days: string[]; onDay: (d: string) => void; nowMs: number; tz: string }) {
  const hours = Array.from({ length: 24 }, (_, h) => h)
  const nowMin = (() => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(nowMs)).split(':').map(Number); return h * 60 + m })()
  const cols = `3.5rem repeat(${days.length}, minmax(${days.length > 1 ? '7rem' : '12rem'}, 1fr))`
  const minuteAt = (e: { clientY: number }, el: HTMLElement) => Math.max(0, Math.min(23 * 60 + 45, Math.round(((e.clientY - el.getBoundingClientRect().top) / HOUR) * 4) * 15))
  return (
    <div className="overflow-x-auto">
      <div className="min-w-fit overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
        <div className="grid border-b border-line bg-surface2" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => (
            <button key={d} type="button" onClick={() => onDay(d)} className={`cursor-pointer px-2 py-2 text-left text-sm ${d === today ? 'font-semibold text-primary' : ''}`}>
              {formatDate(d, { weekday: 'short', day: 'numeric' })}
            </button>
          ))}
        </div>
        <div className="grid border-b border-line" style={{ gridTemplateColumns: cols }}>
          <div className="px-1 py-1 text-right text-[0.65rem] text-muted">all-day</div>
          {days.map((d) => (
            <div
              key={d}
              className="min-h-8 space-y-0.5 border-l border-line p-1"
              onDragOver={(e) => { if (drag.current) e.preventDefault() }}
              onDrop={(e) => { e.preventDefault(); if (drag.current) onMove(drag.current, d, null); drag.current = null }}
              onClick={(e) => { if (notOnButton(e)) onQuick(e.clientX, e.clientY, d, null) }}
            >
              {items.filter((i) => i.date === d && i.allDay).map((it) => <Chip key={it.key} it={it} onOpen={onOpen} onTip={onTip} drag={drag} conflicts={conflicts} />)}
            </div>
          ))}
        </div>
        <div className="max-h-[calc(100vh-14rem)] overflow-y-auto" ref={(el) => { if (el && !el.dataset.scrolled) { el.scrollTop = Math.max(0, (nowMin / 60 - 2) * HOUR); el.dataset.scrolled = '1' } }}>
          <div className="relative grid" style={{ gridTemplateColumns: cols, height: HOUR * 24 }}>
            <div>
              {hours.map((h) => <div key={h} style={{ height: HOUR }} className="pr-1 text-right text-[0.65rem] text-muted"><span className="relative -top-2">{h === 0 ? '' : formatTime(`${h}:00`)}</span></div>)}
            </div>
            {days.map((d) => {
              const timed = items.filter((i) => i.date === d && !i.allDay).sort((a, b) => a.startMin - b.startMin)
              const lanes: number[] = []
              const placed = timed.map((it) => {
                let lane = lanes.findIndex((end) => end <= it.startMin)
                if (lane === -1) { lane = lanes.length; lanes.push(0) }
                lanes[lane] = it.endMin
                return { it, lane }
              })
              return (
                <div
                  key={d}
                  className="relative cursor-pointer border-l border-line"
                  onClick={(e) => { if (notOnButton(e)) { const m = minuteAt(e, e.currentTarget); onQuick(e.clientX, e.clientY, d, hhmm(m)) } }}
                  onDragOver={(e) => { if (drag.current) e.preventDefault() }}
                  onDrop={(e) => { e.preventDefault(); if (drag.current) onMove(drag.current, d, minuteAt(e, e.currentTarget)); drag.current = null }}
                >
                  {hours.map((h) => <div key={h} style={{ height: HOUR }} className="border-b border-line/60" />)}
                  {d === today && (
                    <div aria-hidden="true" className="pointer-events-none absolute left-0 right-0 z-10 border-t-2 border-danger" style={{ top: (nowMin / 60) * HOUR }}>
                      <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-danger" />
                    </div>
                  )}
                  {placed.map(({ it, lane }) => (
                    <div key={it.key} className="absolute px-0.5" style={{ top: (it.startMin / 60) * HOUR, height: Math.max(22, ((it.endMin - it.startMin) / 60) * HOUR - 2), left: `${(lane / lanes.length) * 100}%`, width: `${100 / lanes.length}%` }}>
                      <button
                        type="button"
                        draggable
                        onDragStart={(e) => { drag.current = it; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key); onTip(null) }}
                        onClick={() => onOpen(it)}
                        onMouseEnter={(e) => onTip(it, e.currentTarget)}
                        onMouseLeave={() => onTip(null)}
                        className={`flex h-full w-full cursor-grab flex-col overflow-hidden rounded-lg border px-1.5 py-0.5 text-left text-xs transition-shadow hover:shadow-sm active:cursor-grabbing ${kindStyle[it.kind]} ${it.overdue ? 'border-danger/50' : ''} ${it.done ? 'opacity-60' : ''}`}
                      >
                        <span className="flex items-center gap-1 font-medium"><KindIcon kind={it.kind} /><span className={`min-w-0 flex-1 truncate ${it.done ? 'line-through' : ''}`}>{it.title}</span><Status it={it} conflict={conflicts.has(it.key)} /></span>
                        {it.timeLabel && <span className="opacity-80">{formatTime(it.timeLabel)}</span>}
                      </button>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
