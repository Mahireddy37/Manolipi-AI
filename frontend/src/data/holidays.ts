// System-provided Indian holidays and festivals. Read-only: rows come from public.calendar_holidays (filled by the
// backend importer from a public iCalendar feed or an official CSV) and are cached locally so the app does not
// query the database again for a year it already has. Dates are plain YYYY-MM-DD strings (no time zone).
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { supabase } from '../lib/supabase'

export type HolidayCategory = 'public_holiday' | 'festival' | 'restricted' | 'observance'
export type HolidayStatus = 'official' | 'third_party' | 'tentative'
export type HolidayLang = 'en' | 'hi' | 'te'

export interface Holiday {
  id: string
  date: string
  name: string
  category: HolidayCategory
  state: string | null
  description: string | null
  translations: { hi?: string; te?: string }
  sourceName: string
  sourceUrl: string | null
  status: HolidayStatus
}

export const CATEGORY_LABEL: Record<HolidayCategory, string> = {
  public_holiday: 'Public holiday',
  festival: 'Festival',
  restricted: 'Restricted holiday',
  observance: 'Observance',
}
export const STATUS_LABEL: Record<HolidayStatus, string> = {
  official: 'Official source',
  third_party: 'Third-party dataset',
  tentative: 'Tentative: date may change',
}

/** All 28 states and 8 union territories (ISO 3166-2:IN). */
export const REGIONS: { code: string; name: string }[] = [
  { code: 'IN', name: 'All India (nationwide)' },
  { code: 'IN-AP', name: 'Andhra Pradesh' }, { code: 'IN-AR', name: 'Arunachal Pradesh' }, { code: 'IN-AS', name: 'Assam' },
  { code: 'IN-BR', name: 'Bihar' }, { code: 'IN-CG', name: 'Chhattisgarh' }, { code: 'IN-GA', name: 'Goa' }, { code: 'IN-GJ', name: 'Gujarat' },
  { code: 'IN-HR', name: 'Haryana' }, { code: 'IN-HP', name: 'Himachal Pradesh' }, { code: 'IN-JH', name: 'Jharkhand' }, { code: 'IN-KA', name: 'Karnataka' },
  { code: 'IN-KL', name: 'Kerala' }, { code: 'IN-MP', name: 'Madhya Pradesh' }, { code: 'IN-MH', name: 'Maharashtra' }, { code: 'IN-MN', name: 'Manipur' },
  { code: 'IN-ML', name: 'Meghalaya' }, { code: 'IN-MZ', name: 'Mizoram' }, { code: 'IN-NL', name: 'Nagaland' }, { code: 'IN-OD', name: 'Odisha' },
  { code: 'IN-PB', name: 'Punjab' }, { code: 'IN-RJ', name: 'Rajasthan' }, { code: 'IN-SK', name: 'Sikkim' }, { code: 'IN-TN', name: 'Tamil Nadu' },
  { code: 'IN-TG', name: 'Telangana' }, { code: 'IN-TR', name: 'Tripura' }, { code: 'IN-UP', name: 'Uttar Pradesh' }, { code: 'IN-UT', name: 'Uttarakhand' },
  { code: 'IN-WB', name: 'West Bengal' },
  { code: 'IN-AN', name: 'Andaman and Nicobar Islands' }, { code: 'IN-CH', name: 'Chandigarh' }, { code: 'IN-DH', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: 'IN-DL', name: 'Delhi' }, { code: 'IN-JK', name: 'Jammu and Kashmir' }, { code: 'IN-LA', name: 'Ladakh' }, { code: 'IN-LD', name: 'Lakshadweep' },
  { code: 'IN-PY', name: 'Puducherry' },
]
export const regionName = (code: string | null) => REGIONS.find((r) => r.code === (code ?? 'IN'))?.name ?? 'All India'

// ── visibility / region / language preferences (this browser) ──
export interface HolidayPrefs { region: string; showPublic: boolean; showFestivals: boolean; lang: HolidayLang }
const PREFS_KEY = 'mindflow.holidays.prefs.v1'
const DEFAULT_PREFS: HolidayPrefs = { region: 'IN', showPublic: true, showFestivals: true, lang: 'en' }
const listeners = new Set<() => void>()
let prefs: HolidayPrefs = (() => { try { return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<HolidayPrefs>) } } catch { return DEFAULT_PREFS } })()
export const useHolidayPrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => prefs, () => prefs)
export function setHolidayPrefs(patch: Partial<HolidayPrefs>): void {
  prefs = { ...prefs, ...patch }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* private mode */ }
  listeners.forEach((l) => l())
}

export const localName = (h: Holiday, lang: HolidayLang) => (lang !== 'en' ? h.translations[lang] : undefined) ?? h.name

// ── loading + cache ──
const CACHE_KEY = 'mindflow.holidays.cache.v1'
const TTL_MS = 7 * 24 * 3600 * 1000
type Row = { id: string; holiday_date: string; name: string; category: HolidayCategory; state: string | null; description: string | null; translations: Holiday['translations'] | null; source_name: string; source_url: string | null; verification_status: HolidayStatus }
const toHoliday = (r: Row): Holiday => ({ id: r.id, date: r.holiday_date, name: r.name, category: r.category, state: r.state, description: r.description, translations: r.translations ?? {}, sourceName: r.source_name, sourceUrl: r.source_url, status: r.verification_status })

const mem = new Map<number, Holiday[]>() // year -> every row for the year (nationwide + states)
const pending = new Map<number, Promise<void>>()
const readDisk = (): Record<string, { at: number; rows: Holiday[] }> => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') } catch { return {} } }
// Years cached earlier are there for the first render; those past their time are shown too, and refreshed in the background.
const stale = new Set<number>()
const tried = new Set<number>()
if (typeof window !== 'undefined') for (const [y, d] of Object.entries(readDisk())) if (Array.isArray(d?.rows)) { mem.set(Number(y), d.rows); if (Date.now() - d.at >= TTL_MS) stale.add(Number(y)) }
const needed = (y: number) => !mem.has(y) || stale.has(y)
let version = 0
const versionListeners = new Set<() => void>()
const useVersion = () => useSyncExternalStore((l) => { versionListeners.add(l); return () => versionListeners.delete(l) }, () => version, () => version)

async function loadYear(year: number): Promise<void> {
  if (!needed(year)) return
  if (!supabase) { mem.set(year, []); return }
  const { data, error } = await supabase.from('calendar_holidays').select('id,holiday_date,name,category,state,description,translations,source_name,source_url,verification_status')
    .gte('holiday_date', `${year}-01-01`).lte('holiday_date', `${year}-12-31`).order('holiday_date').limit(2000)
  tried.add(year)
  if (error) return // offline / not migrated yet: keep what is cached, retry on the next visit
  stale.delete(year)
  const rows = (data as Row[]).map(toHoliday)
  mem.set(year, rows)
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readDisk(), [year]: { at: Date.now(), rows } })) } catch { /* quota */ }
}

/** Holidays for the given years in the chosen region, with the visibility toggles applied and duplicates removed. */
export function useHolidays(years: number[], opts: { ignoreVisibility?: boolean } = {}): { holidays: Holiday[]; prefs: HolidayPrefs; loading: boolean } {
  const p = useHolidayPrefs()
  const v = useVersion()
  const key = years.join(',')
  useEffect(() => {
    let alive = true
    const missing = [...new Set(years)].filter(needed)
    if (!missing.length) return
    void Promise.all(missing.map((y) => (pending.get(y) ?? pending.set(y, loadYear(y).finally(() => pending.delete(y))).get(y)!))).then(() => { if (alive) { version++; versionListeners.forEach((l) => l()) } })
    return () => { alive = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const holidays = useMemo(() => {
    const out = new Map<string, Holiday>()
    for (const y of years) for (const h of mem.get(y) ?? []) {
      if (h.state && h.state !== p.region) continue // other states' records
      if (!opts.ignoreVisibility && (h.category === 'public_holiday' ? !p.showPublic : !p.showFestivals)) continue
      // The same observance can exist nationwide and for a state, or as holiday + festival: show it once (state / public wins).
      const k = `${h.date}|${h.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`
      const prev = out.get(k)
      if (!prev || (h.state && !prev.state) || (h.category === 'public_holiday' && prev.category !== 'public_holiday')) out.set(k, h)
    }
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, v, p.region, p.showPublic, p.showFestivals, opts.ignoreVisibility])
  return { holidays, prefs: p, loading: years.some((y) => !mem.has(y) && !tried.has(y)) }
}
