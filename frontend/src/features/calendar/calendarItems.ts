// Builds calendar entries from the SAME records used elsewhere (events, tasks, reminders) — nothing is copied.
import { eventEndMs, eventStartMs } from '../../data/selectors'
import { occurrencesInRange } from '../../data/schedule'
import { addDays, daysBetween, wallClock, zonedToMs } from '../../data/time'
import { localName, type Holiday, type HolidayLang } from '../../data/holidays'
import type { WorkspaceState } from '../../data/types'

export type ItemKind = 'event' | 'task' | 'reminder' | 'holiday' | 'festival'

export interface CalItem {
  key: string
  kind: ItemKind
  id: string
  title: string
  date: string // day this entry is shown on (profile time zone, or the date itself for all-day/date-only)
  allDay: boolean
  startMin: number // minutes from midnight (timed entries)
  endMin: number
  done?: boolean
  overdue?: boolean // open task whose due moment has passed
  priority?: string
  sub?: string // short extra line for tooltips (e.g. status)
  timeLabel?: string
}

const hhmm = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** `from` inclusive, `to` exclusive (YYYY-MM-DD), viewed in `tz`. */
export function buildItems(ws: WorkspaceState, from: string, to: string, tz: string, nowMs: number = Date.now(), holidays: Holiday[] = [], lang: HolidayLang = 'en'): CalItem[] {
  const out: CalItem[] = []
  const fromMs = zonedToMs(from, null, tz)
  const toMs = zonedToMs(to, null, tz)

  for (const e of ws.events) {
    if (e.allDay) {
      const span = daysBetween(e.startDate, e.endDate)
      for (let i = 0; i <= span; i++) {
        const d = addDays(e.startDate, i)
        if (d >= from && d < to) out.push({ key: `${e.id}:${d}`, kind: 'event', id: e.id, title: e.title, date: d, allDay: true, startMin: 0, endMin: 0 })
      }
    } else {
      const s = eventStartMs(e)
      const en = eventEndMs(e)
      if (en <= fromMs || s >= toMs) continue
      const ws0 = wallClock(s, tz)
      const we = wallClock(en, tz)
      const endMin = we.date === ws0.date ? hhmm(we.time) : 24 * 60
      out.push({ key: e.id, kind: 'event', id: e.id, title: e.title, date: ws0.date, allDay: false, startMin: hhmm(ws0.time), endMin: Math.max(endMin, hhmm(ws0.time) + 30), timeLabel: ws0.time })
    }
  }

  for (const t of ws.tasks) {
    if (!t.dueDate) continue
    if (t.dueTime) {
      const w = wallClock(zonedToMs(t.dueDate, t.dueTime, t.timezone), tz)
      if (w.date >= from && w.date < to) out.push({ key: t.id, kind: 'task', id: t.id, title: t.title, date: w.date, allDay: false, startMin: hhmm(w.time), endMin: hhmm(w.time) + 30, done: t.status === 'completed', overdue: t.status !== 'completed' && zonedToMs(t.dueDate, t.dueTime, t.timezone) < nowMs, priority: t.priority, timeLabel: w.time })
    } else if (t.dueDate >= from && t.dueDate < to) {
      out.push({ key: t.id, kind: 'task', id: t.id, title: t.title, date: t.dueDate, allDay: true, startMin: 0, endMin: 0, done: t.status === 'completed', overdue: t.status !== 'completed' && t.dueDate < wallClock(nowMs, tz).date, priority: t.priority })
    }
  }

  for (const r of ws.reminders) {
    if (!r.enabled) continue
    for (const ms of occurrencesInRange(r, fromMs, toMs, 120)) {
      const w = wallClock(ms, tz)
      out.push({ key: `${r.id}:${ms}`, kind: 'reminder', id: r.id, title: r.title, date: w.date, allDay: false, startMin: hhmm(w.time), endMin: hhmm(w.time) + 30, timeLabel: w.time })
    }
  }
  for (const h of holidays) {
    if (h.date < from || h.date >= to) continue
    // System records: all-day, plain dates (never converted between time zones).
    out.push({ key: `h:${h.id}`, kind: h.category === 'public_holiday' ? 'holiday' : 'festival', id: h.id, title: localName(h, lang), date: h.date, allDay: true, startMin: 0, endMin: 0 })
  }
  return out
}
