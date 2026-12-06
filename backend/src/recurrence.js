// Recurrence maths for reminders, ported from frontend/src/data/schedule.ts + time.ts so the background worker advances a
// repeating reminder exactly like the browser does. Parity is enforced by tests/fixtures/recurrence.json, which both the
// frontend (vitest) and the backend (node:test) check against their own implementation.
const pad = (n) => String(n).padStart(2, '0')

function partsInZone(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const o = {}
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second }
}

/** UTC instant (ms) of a wall-clock date + time in `tz`. */
export function zonedToMs(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = (time ?? '00:00').split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0)
  let ms = guess
  for (let i = 0; i < 2; i++) {
    const p = partsInZone(ms, tz)
    ms = ms - (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - guess)
  }
  return ms
}

const addDays = (date, n) => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}` }
const weekday = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
function addMonthsClamped(date, n, anchorDay) {
  const [y, m] = date.split('-').map(Number)
  const total = m - 1 + n
  const ny = y + Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(anchorDay, last))}`
}

function nthDate(start, repeat, n) {
  if (repeat === 'daily') return addDays(start, n)
  if (repeat === 'weekly') return addDays(start, 7 * n)
  if (repeat === 'monthly') return addMonthsClamped(start, n, Number(start.split('-')[2]))
  if (repeat === 'weekdays') {
    let d0 = start
    while (weekday(d0) === 0 || weekday(d0) === 6) d0 = addDays(d0, 1)
    const off = weekday(d0) - 1
    const p = off + n
    return addDays(d0, Math.floor(p / 5) * 7 + (p % 5) - off)
  }
  return start
}

// A safe UNDER-estimate of how many occurrences happened before `afterMs` (never skips a valid occurrence).
function startIndex(date, repeat, afterMs) {
  const days = (afterMs - Date.parse(`${date}T00:00:00Z`)) / 86_400_000
  const est = repeat === 'daily' ? days - 2 : repeat === 'weekly' ? days / 7 - 2 : repeat === 'monthly' ? days / 31 - 2 : repeat === 'weekdays' ? (days * 5) / 7 - 3 : 0
  return Math.max(0, Math.floor(est))
}

/**
 * First occurrence strictly after `afterMs`, as a UTC ms instant, or null (one-time reminders, or none left).
 * `scheduleLocal` is the wall-clock first occurrence "YYYY-MM-DDTHH:mm" in `timezone`.
 */
export function nextOccurrenceMs({ scheduleLocal, timezone, repeat }, afterMs) {
  const [date, time = '09:00'] = scheduleLocal.split('T')
  if (repeat === 'none') { const ms = zonedToMs(date, time, timezone); return ms > afterMs ? ms : null }
  for (let n = startIndex(date, repeat, afterMs), end = n + 4000; n < end; n++) {
    const ms = zonedToMs(nthDate(date, repeat, n), time, timezone)
    if (ms > afterMs) return ms
  }
  return null
}
