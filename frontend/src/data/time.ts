// Time helpers. Instants are ISO UTC strings; wall-clock values are "YYYY-MM-DD" / "HH:mm" in an IANA zone.

export function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function allTimezones(): string[] {
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf
    const list = fn ? fn('timeZone') : []
    if (list.length) return list.includes('UTC') ? list : ['UTC', ...list]
  } catch {
    /* fall through */
  }
  return ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney']
}

interface Parts {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    fmtCache.set(tz, f)
  }
  return f
}

function partsInZone(ms: number, tz: string): Parts {
  const out: Record<string, number> = {}
  for (const p of formatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value)
  }
  return { y: out.year, mo: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second }
}

/** Convert a wall-clock date+time in `tz` to a UTC instant (ms). */
export function zonedToMs(date: string, time: string | null, tz: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = (time ?? '00:00').split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0)
  let ms = guess
  for (let i = 0; i < 2; i++) {
    const p = partsInZone(ms, tz)
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s)
    ms = ms - (asUtc - guess)
  }
  return ms
}

export function zonedToIso(date: string, time: string | null, tz: string): string {
  return new Date(zonedToMs(date, time, tz)).toISOString()
}

/** Wall-clock parts of an instant in `tz`. */
export function wallClock(ms: number | string, tz: string): { date: string; time: string } {
  const n = typeof ms === 'string' ? Date.parse(ms) : ms
  const p = partsInZone(n, tz)
  return { date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`, time: `${pad(p.h)}:${pad(p.mi)}` }
}

export function todayIn(tz: string, now: number = Date.now()): string {
  return wallClock(now, tz).date
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}

export function addMonthsClamped(date: string, n: number, anchorDay?: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const day = anchorDay ?? d
  const total = m - 1 + n
  const ny = y + Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(day, last))}`
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function startOfWeek(date: string): string {
  return addDays(date, -weekday(date))
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000)
}

export function formatDate(date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)))
}

export function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${suffix}`
}

export function formatInstant(iso: string, tz: string): string {
  const { date, time } = wallClock(iso, tz)
  return `${formatDate(date)} · ${formatTime(time)}`
}

export function relativeTime(iso: string, now: number = Date.now()): string {
  const diff = now - Date.parse(iso)
  const abs = Math.abs(diff)
  const mins = Math.round(abs / 60000)
  let s: string
  if (mins < 1) s = 'just now'
  else if (mins < 60) s = `${mins} min`
  else if (mins < 60 * 24) s = `${Math.round(mins / 60)} h`
  else s = `${Math.round(mins / 1440)} d`
  if (s === 'just now') return s
  return diff >= 0 ? `${s} ago` : `in ${s}`
}
