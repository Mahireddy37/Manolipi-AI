// Free-time-slot suggestions for pending tasks. Pure and deterministic: the model never works out times, it only
// explains what this module computed from the user's own calendar events and open tasks.
import { addDays, startOfDayMs, todayIn, weekdayIn } from './time.js'

export const SLOT_DEFAULTS = { days: 7, dayStartMin: 9 * 60, dayEndMin: 18 * 60, durationMin: 60, minFreeMin: 30, maxTasks: 8, skipWeekends: false }

const PRIORITY = { high: 0, medium: 1, low: 2 }
const MIN = 60_000
const hhmm = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))

/** Subtracts busy [start,end) intervals from a window; returns the remaining free intervals (ms). */
export function subtractBusy(window, busy) {
  let free = [window]
  for (const [bs, be] of busy) {
    const next = []
    for (const [fs, fe] of free) {
      if (be <= fs || bs >= fe) { next.push([fs, fe]); continue }
      if (bs > fs) next.push([fs, bs])
      if (be < fe) next.push([be, fe])
    }
    free = next
  }
  return free
}

/**
 * @param {{ events: object[], tasks: object[], tz: string, nowMs: number, opts?: Partial<typeof SLOT_DEFAULTS> }} input
 * events: rows with all_day, start_at, end_at. tasks: open task rows (title, priority, due_at, status).
 */
export function suggestSlots({ events, tasks, tz, nowMs, opts = {} }) {
  const o = { ...SLOT_DEFAULTS, ...opts }
  const today = todayIn(tz, nowMs)
  const busy = (events ?? [])
    .filter((e) => !e.all_day && e.start_at && e.end_at)
    .map((e) => [Date.parse(e.start_at), Date.parse(e.end_at)])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)

  const free = [] // { date, start, end } in ms, earliest first
  for (let i = 0; i < o.days; i++) {
    const d = addDays(today, i)
    if (o.skipWeekends && ['Saturday', 'Sunday'].includes(weekdayIn(tz, startOfDayMs(d, tz) + 12 * 3600_000))) continue
    const base = startOfDayMs(d, tz)
    let start = base + o.dayStartMin * MIN
    const end = base + o.dayEndMin * MIN
    if (i === 0) start = Math.max(start, Math.ceil(nowMs / (15 * MIN)) * 15 * MIN) // nothing in the past; round up to a quarter hour
    if (end - start < o.minFreeMin * MIN) continue
    for (const [fs, fe] of subtractBusy([start, end], busy)) if (fe - fs >= o.minFreeMin * MIN) free.push({ date: d, start: fs, end: fe })
  }

  const order = [...(tasks ?? [])]
    .filter((t) => t.status !== 'completed')
    .sort((a, b) => (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity) || (PRIORITY[a.priority] ?? 1) - (PRIORITY[b.priority] ?? 1))
    .slice(0, o.maxTasks)

  const pool = free.map((f) => ({ ...f })) // consumed as tasks are placed
  const dur = o.durationMin * MIN
  const assignments = order.map((task) => {
    const deadline = task.due_at ? Date.parse(task.due_at) : Infinity
    const overdue = deadline < nowMs
    // Earliest gap that fits; a task with a future deadline must also finish before it.
    const slot = pool.find((f) => f.end - f.start >= dur && (overdue || f.start + dur <= deadline))
    if (!slot) return { task, slot: null, overdue, reason: deadline < Infinity && !overdue ? 'no free gap before its deadline' : 'no free gap in the window' }
    const start = slot.start
    slot.start += dur
    return { task, overdue, slot: { date: slot.date, start, end: start + dur, startLabel: hhmm(start, tz), endLabel: hhmm(start + dur, tz) } }
  })
  const freeLabel = free.map((f) => ({ date: f.date, from: hhmm(f.start, tz), to: hhmm(f.end, tz), minutes: Math.round((f.end - f.start) / MIN) }))
  return { free: freeLabel, assignments, options: o }
}
