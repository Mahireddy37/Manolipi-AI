// Deterministic recurrence maths for reminders (DPR Ch.05: recurrence runs in application code, never in an LLM).
import type { Reminder, RepeatRule } from './types'
import { addDays, addMonthsClamped, weekday, zonedToMs } from './time'

type Schedulable = Pick<Reminder, 'scheduleLocal' | 'timezone' | 'repeat'>

function split(local: string): { date: string; time: string } {
  const [date, time] = local.split('T')
  return { date, time: time ?? '09:00' }
}

/** The n-th local occurrence date (0 = first) for a repeat rule, or null if the rule never produces it. */
function nthDate(startDate: string, repeat: RepeatRule, n: number): string {
  switch (repeat) {
    case 'daily':
      return addDays(startDate, n)
    case 'weekly':
      return addDays(startDate, 7 * n)
    case 'monthly':
      return addMonthsClamped(startDate, n, Number(startDate.split('-')[2])) // clamps to month end
    case 'weekdays': {
      // O(1): first weekday on/after the start, then step n weekdays (5 per week).
      let d0 = startDate
      while (weekday(d0) === 0 || weekday(d0) === 6) d0 = addDays(d0, 1)
      const off = weekday(d0) - 1 // Monday = 0 … Friday = 4
      const p = off + n
      return addDays(d0, Math.floor(p / 5) * 7 + (p % 5) - off)
    }
    default:
      return startDate
  }
}

/**
 * Index to start scanning from: a safe UNDER-estimate of how many occurrences happened before `afterMs`, so a reminder
 * created years ago does not scan (and format a date for) every occurrence since. Never skips a valid occurrence.
 */
function startIndex(date: string, repeat: RepeatRule, afterMs: number): number {
  const days = (afterMs - Date.parse(`${date}T00:00:00Z`)) / 86_400_000
  const est = repeat === 'daily' ? days - 2 : repeat === 'weekly' ? days / 7 - 2 : repeat === 'monthly' ? days / 31 - 2 : repeat === 'weekdays' ? (days * 5) / 7 - 3 : 0
  return Math.max(0, Math.floor(est))
}

/** First occurrence strictly after `afterMs` (or the first occurrence at/after it when `inclusive`). */
export function nextOccurrenceMs(r: Schedulable, afterMs: number, inclusive = false): number | null {
  const { date, time } = split(r.scheduleLocal)
  const ok = (ms: number) => (inclusive ? ms >= afterMs : ms > afterMs)
  if (r.repeat === 'none') {
    const ms = zonedToMs(date, time, r.timezone)
    return ok(ms) ? ms : null
  }
  for (let n = startIndex(date, r.repeat, afterMs), end = n + 4000; n < end; n++) {
    const ms = zonedToMs(nthDate(date, r.repeat, n), time, r.timezone)
    if (ok(ms)) return ms
  }
  return null
}

/** All occurrences in [fromMs, toMs). Used by the calendar to show recurring reminders without duplicating records. */
export function occurrencesInRange(r: Schedulable, fromMs: number, toMs: number, limit = 400): number[] {
  const out: number[] = []
  const { date, time } = split(r.scheduleLocal)
  if (r.repeat === 'none') {
    const ms = zonedToMs(date, time, r.timezone)
    return ms >= fromMs && ms < toMs ? [ms] : []
  }
  for (let n = startIndex(date, r.repeat, fromMs), end = n + 4000; n < end && out.length < limit; n++) {
    const ms = zonedToMs(nthDate(date, r.repeat, n), time, r.timezone)
    if (ms >= toMs) break
    if (ms >= fromMs) out.push(ms)
  }
  return out
}

/** nextFireAt for a reminder given the current clock. One-time reminders keep their instant until fired. */
export function computeNextFire(r: Schedulable & Pick<Reminder, 'firedOnce'>, nowMs: number): string | null {
  if (r.repeat === 'none') {
    const ms = zonedToMs(split(r.scheduleLocal).date, split(r.scheduleLocal).time, r.timezone)
    return r.firedOnce ? null : new Date(ms).toISOString()
  }
  const ms = nextOccurrenceMs(r, nowMs, false)
  return ms === null ? null : new Date(ms).toISOString()
}

export const REPEAT_LABEL: Record<RepeatRule, string> = {
  none: 'Does not repeat',
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
}
