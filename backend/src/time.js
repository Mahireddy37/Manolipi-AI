// Wall-clock helpers in an IANA time zone (the user's profile zone). Mirrors frontend data/time.ts semantics.
const fmtCache = new Map()
function parts(ms, tz) {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'long' })
    fmtCache.set(tz, f)
  }
  const o = {}
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value
  return o
}
export const validTz = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }
export const todayIn = (tz, ms = Date.now()) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}` }
export const clockIn = (tz, ms = Date.now()) => { const p = parts(ms, tz); return `${p.hour}:${p.minute}` }
export const weekdayIn = (tz, ms = Date.now()) => parts(ms, tz).weekday
export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}
/** UTC instant (ms) of 00:00 on `date` in `tz`. */
export function startOfDayMs(date, tz) {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  let off = offsetMs(guess, tz)
  let t = guess - off
  const off2 = offsetMs(t, tz)
  if (off2 !== off) t = guess - off2
  return t
}
function offsetMs(ms, tz) {
  const p = parts(ms, tz)
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000
}
export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
