import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react'
import { todayIn } from '../../data/time'

// Reusable date and time pickers. Values are plain wall-clock strings ("YYYY-MM-DD", "HH:mm") exactly like the native
// inputs they replace, so storage, reminders and time zone handling are unchanged: no conversion ever happens here.

const control =
  'flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-line-strong bg-surface px-2.5 text-left text-sm text-ink transition-colors hover:border-muted disabled:cursor-not-allowed disabled:opacity-60'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const p2 = (n: number) => String(n).padStart(2, '0')

// ---------- pure helpers (exported for tests) ----------
export const isoDate = (y: number, m: number, d: number) => `${y}-${p2(m + 1)}-${p2(d)}`
export function parseIso(v: string): { y: number; m: number; d: number } | null {
  const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!x) return null
  const y = +x[1], m = +x[2] - 1, d = +x[3]
  const t = new Date(Date.UTC(y, m, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m && t.getUTCDate() === d ? { y, m, d } : null
}
/** "2026-12-07" → "07-12-2026" */
export const formatDate = (v: string) => { const p = parseIso(v); return p ? `${p2(p.d)}-${p2(p.m + 1)}-${p.y}` : '' }
/** "15:30" → "03:30 PM" */
export function formatTime(v: string) {
  const x = /^(\d{1,2}):(\d{2})$/.exec(v)
  if (!x) return ''
  const h = +x[1]
  return `${p2(h % 12 || 12)}:${x[2]} ${h >= 12 ? 'PM' : 'AM'}`
}
/** Accepts "3:30 pm", "03:30PM", "3pm", "1530", "15:30", "930 am". Returns "HH:mm" or null when invalid or incomplete. */
export function parseTimeText(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\./g, '')
  const x = /^(\d{1,2})(?::?(\d{2}))?\s*(a|p|am|pm)?$/.exec(s)
  if (!x) return null
  let h = +x[1]
  const mi = x[2] === undefined ? 0 : +x[2]
  if (mi > 59) return null
  if (x[3]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (x[3].startsWith('p') ? 12 : 0)
  } else if (h > 23) return null
  return `${p2(h)}:${p2(mi)}`
}
/** "IST (Asia/Kolkata)" for Indian users; "GMT+1 (Europe/London)"-style elsewhere. */
export function tzLabel(tz: string): string {
  if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return 'IST (Asia/Kolkata)'
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')
    return part ? `${part.value} (${tz})` : tz
  } catch {
    return tz
  }
}

// ---------- popover plumbing ----------
interface Pos { left: number; top?: number; bottom?: number; maxH: number }
function usePopover(width: number, height: number) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<Pos | null>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const place = () => {
    const r = anchor.current?.getBoundingClientRect()
    if (!r) return
    const w = Math.min(width, window.innerWidth - 16)
    const below = window.innerHeight - r.bottom - 8
    const above = r.top - 8
    const up = below < Math.min(height, 340) && above > below
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
    setPos({ left, maxH: Math.max(160, up ? above - 4 : below - 4), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
  }
  const show = () => { place(); setOpen(true) }
  const close = (refocus = true) => { setOpen(false); if (refocus) anchor.current?.focus() }
  useLayoutEffect(() => { if (open) place() }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!anchor.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false) }
    const scroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', place)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', place) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const style = pos ? { position: 'fixed' as const, left: pos.left, top: pos.top, bottom: pos.bottom, width: Math.min(width, window.innerWidth - 16), maxHeight: pos.maxH } : undefined
  return { open, show, close, setOpen, anchor, pop, style }
}

function Popover({ id, label, pop, style, onKeyDown, children }: { id: string; label: string; pop: React.RefObject<HTMLDivElement | null>; style?: React.CSSProperties; onKeyDown: (e: React.KeyboardEvent) => void; children: ReactNode }) {
  // Rendered in a portal so a dialog's scroll area can never clip it.
  return createPortal(
    <div ref={pop} id={id} role="dialog" aria-label={label} style={style} onKeyDown={onKeyDown} className="select-menu z-[1000] overflow-auto rounded-xl border border-line bg-surface p-3 shadow-xl">
      {children}
    </div>,
    document.body,
  )
}

interface CommonProps {
  id?: string
  disabled?: boolean
  'aria-label'?: string
  'data-autofocus'?: boolean | string
  className?: string
}

// ---------- DatePicker ----------
export function DatePicker({ id, value, onChange, min, tz, disabled, placeholder = 'DD-MM-YYYY', clearable = true, className = '', ...rest }: CommonProps & {
  value: string; onChange: (v: string) => void; min?: string; tz?: string; placeholder?: string; clearable?: boolean
}) {
  const popId = useId()
  const { open, show, close, anchor, pop, style } = usePopover(288, 360)
  const today = todayIn(tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')
  const sel = parseIso(value)
  const base = sel ?? parseIso(today)!
  const [view, setView] = useState({ y: base.y, m: base.m })
  const [mode, setMode] = useState<'days' | 'months' | 'years'>('days')
  const [focus, setFocus] = useState(isoDate(base.y, base.m, base.d))
  const grid = useRef<HTMLDivElement>(null)

  const openIt = () => {
    const b = parseIso(value) ?? parseIso(today)!
    setView({ y: b.y, m: b.m }); setFocus(isoDate(b.y, b.m, b.d)); setMode('days'); show()
  }
  useEffect(() => { if (open && mode === 'days') grid.current?.querySelector<HTMLButtonElement>(`[data-d="${focus}"]`)?.focus() }, [open, mode, focus, view])

  const pick = (v: string) => { if (min && v < min) return; onChange(v); close() }
  const shift = (days: number) => {
    const f = parseIso(focus)!
    const t = new Date(Date.UTC(f.y, f.m, f.d + days))
    setFocus(isoDate(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()))
    setView({ y: t.getUTCFullYear(), m: t.getUTCMonth() })
  }
  const shiftMonth = (n: number) => {
    const f = parseIso(focus)!
    const t = new Date(Date.UTC(f.y, f.m + n, 1))
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
    setFocus(isoDate(t.getUTCFullYear(), t.getUTCMonth(), Math.min(f.d, last)))
    setView({ y: t.getUTCFullYear(), m: t.getUTCMonth() })
  }
  const nav = (n: number) => setView((v) => { const t = new Date(Date.UTC(v.y, v.m + n, 1)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() } })

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (mode !== 'days') return
    const keys: Record<string, () => void> = {
      ArrowLeft: () => shift(-1), ArrowRight: () => shift(1), ArrowUp: () => shift(-7), ArrowDown: () => shift(7),
      PageUp: () => shiftMonth(-1), PageDown: () => shiftMonth(1),
    }
    if (keys[e.key]) { e.preventDefault(); keys[e.key]() }
  }

  const first = (new Date(Date.UTC(view.y, view.m, 1)).getUTCDay() + 6) % 7
  const count = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate()
  const cells = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)]
  const yearStart = view.y - 5

  return (
    <>
      <button
        ref={anchor} type="button" id={id} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popId : undefined}
        aria-label={rest['aria-label']} data-autofocus={rest['data-autofocus']} onClick={() => (open ? close() : openIt())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); openIt() } }}
        className={`${control} ${className}`}
      >
        <span className={`truncate ${value ? '' : 'text-faint'}`}>{formatDate(value) || placeholder}</span>
        <CalendarDays size={16} aria-hidden className="shrink-0 text-muted" />
      </button>
      {open && (
        <Popover id={popId} label="Choose a date" pop={pop} style={style} onKeyDown={onKey}>
          <div className="mb-2 flex items-center justify-between gap-1">
            <button type="button" aria-label={mode === 'years' ? 'Previous years' : 'Previous month'} onClick={() => (mode === 'years' ? setView((v) => ({ ...v, y: v.y - 12 })) : nav(-1))} className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"><ChevronLeft size={16} /></button>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Choose month" onClick={() => setMode(mode === 'months' ? 'days' : 'months')} className="cursor-pointer rounded-md px-2 py-1 text-sm font-medium hover:bg-hover">{MONTHS[view.m]}</button>
              <button type="button" aria-label="Choose year" onClick={() => setMode(mode === 'years' ? 'days' : 'years')} className="cursor-pointer rounded-md px-2 py-1 text-sm font-medium hover:bg-hover">{view.y}</button>
            </div>
            <button type="button" aria-label={mode === 'years' ? 'Next years' : 'Next month'} onClick={() => (mode === 'years' ? setView((v) => ({ ...v, y: v.y + 12 })) : nav(1))} className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"><ChevronRight size={16} /></button>
          </div>

          {mode === 'days' && (
            <div ref={grid} role="grid" aria-label={`${MONTHS[view.m]} ${view.y}`}>
              <div className="grid grid-cols-7 text-center text-xs text-muted">{WEEK.map((w) => <span key={w} className="py-1">{w}</span>)}</div>
              <div className="grid grid-cols-7 gap-y-0.5">
                {cells.map((d, i) => {
                  if (d === null) return <span key={`b${i}`} />
                  const iso = isoDate(view.y, view.m, d)
                  const disabledDay = !!min && iso < min
                  const isSel = iso === value, isToday = iso === today
                  return (
                    <button
                      key={iso} type="button" role="gridcell" data-d={iso} tabIndex={iso === focus ? 0 : -1} disabled={disabledDay} aria-selected={isSel} aria-current={isToday ? 'date' : undefined}
                      aria-label={`${d} ${MONTHS[view.m]} ${view.y}`} onClick={() => pick(iso)}
                      className={`mx-auto h-8 w-8 cursor-pointer rounded-full text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${isSel ? 'bg-primary font-medium text-white' : isToday ? 'border border-primary font-medium text-primary hover:bg-hover' : 'text-ink hover:bg-hover'}`}
                    >{d}</button>
                  )
                })}
              </div>
            </div>
          )}
          {mode === 'months' && (
            <div className="grid grid-cols-3 gap-1">
              {MONTHS.map((m, i) => <button key={m} type="button" onClick={() => { setView((v) => ({ ...v, m: i })); setFocus(isoDate(view.y, i, 1)); setMode('days') }} className={`h-9 cursor-pointer rounded-md text-sm hover:bg-hover ${i === view.m ? 'bg-selected font-medium' : ''}`}>{m.slice(0, 3)}</button>)}
            </div>
          )}
          {mode === 'years' && (
            <div className="grid grid-cols-3 gap-1">
              {Array.from({ length: 12 }, (_, i) => yearStart + i).map((y) => <button key={y} type="button" onClick={() => { setView((v) => ({ ...v, y })); setFocus(isoDate(y, view.m, 1)); setMode('days') }} className={`h-9 cursor-pointer rounded-md text-sm hover:bg-hover ${y === view.y ? 'bg-selected font-medium' : ''}`}>{y}</button>)}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button type="button" onClick={() => pick(today)} className="cursor-pointer rounded-md px-2 py-1 text-sm font-medium text-primary hover:bg-hover">Today</button>
            {clearable && <button type="button" onClick={() => { onChange(''); close() }} className="cursor-pointer rounded-md px-2 py-1 text-sm text-muted hover:bg-hover hover:text-ink">Clear</button>}
          </div>
        </Popover>
      )}
    </>
  )
}

// ---------- TimePicker ----------
export function TimePicker({ id, value, onChange, tz, disabled, placeholder = '--:-- --', clearable = true, className = '', ...rest }: CommonProps & {
  value: string; onChange: (v: string) => void; tz?: string; placeholder?: string; clearable?: boolean
}) {
  const popId = useId()
  const { open, show, close, anchor, pop, style } = usePopover(272, 380)
  const [text, setText] = useState('')
  const [h12, setH12] = useState(12)
  const [mi, setMi] = useState(0)
  const [pm, setPm] = useState(false)
  const [error, setError] = useState('')
  const hours = useRef<HTMLDivElement>(null)
  const mins = useRef<HTMLDivElement>(null)

  const apply = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number)
    setH12(h % 12 || 12); setMi(m); setPm(h >= 12); setText(formatTime(hhmm)); setError('')
  }
  const openIt = () => {
    const init = /^\d{2}:\d{2}$/.test(value) ? value : ''
    if (init) apply(init); else { setText(''); setError(''); setH12(9); setMi(0); setPm(false) }
    show()
  }
  useEffect(() => {
    if (!open) return
    for (const el of [hours.current, mins.current]) el?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'center' })
  }, [open])

  const to24 = (h: number, p: boolean) => p14(h, p)
  const wheel = (nh: number, nm: number, np: boolean) => { setH12(nh); setMi(nm); setPm(np); setText(formatTime(`${p2(to24(nh, np))}:${p2(nm)}`)); setError('') }
  const confirm = () => {
    const trimmed = text.trim()
    if (!trimmed) { onChange(''); close(); return }
    const parsed = parseTimeText(trimmed)
    if (!parsed) { setError('Enter a valid time, for example 03:30 PM.'); return }
    // "3:30" without AM/PM is taken from the AM/PM toggle, so a half-typed time never silently becomes the wrong half of the day.
    const hasMeridiem = /[ap]/i.test(trimmed)
    const final = hasMeridiem || parseInt(parsed, 10) > 12 || parsed.startsWith('00') ? parsed : `${p2(to24(parseInt(parsed, 10) % 12 || 12, pm))}:${parsed.slice(3)}`
    onChange(final); close()
  }
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }

  const item = (active: boolean) => `mx-auto flex h-8 w-full shrink-0 cursor-pointer items-center justify-center rounded-md text-sm transition-colors hover:bg-hover ${active ? 'bg-primary font-medium text-white hover:bg-primary' : 'text-ink'}`

  return (
    <>
      <button
        ref={anchor} type="button" id={id} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popId : undefined}
        aria-label={rest['aria-label']} data-autofocus={rest['data-autofocus']} onClick={() => (open ? close() : openIt())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); openIt() } }}
        className={`${control} ${className}`}
      >
        <span className={`truncate ${value ? '' : 'text-faint'}`}>{formatTime(value) || placeholder}</span>
        <Clock size={16} aria-hidden className="shrink-0 text-muted" />
      </button>
      {open && (
        <Popover id={popId} label="Choose a time" pop={pop} style={style} onKeyDown={onKey}>
          <label className="block text-xs font-medium text-muted" htmlFor={`${popId}-t`}>Type a time</label>
          <input
            id={`${popId}-t`} autoFocus value={text} placeholder="03:30 PM" aria-invalid={!!error} inputMode="text" autoComplete="off"
            onChange={(e) => { setText(e.target.value); setError(''); const p = parseTimeText(e.target.value); if (p && /[ap]/i.test(e.target.value)) { const [h, m] = p.split(':').map(Number); setH12(h % 12 || 12); setMi(m); setPm(h >= 12) } }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm() } }}
            className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm text-ink placeholder:text-faint"
          />
          {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
          <div className="mt-2 grid grid-cols-3 gap-2">
            <div ref={hours} role="listbox" aria-label="Hour" className="flex h-40 flex-col gap-0.5 overflow-y-auto pr-0.5">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <button key={h} type="button" role="option" aria-selected={h === h12} onClick={() => wheel(h, mi, pm)} className={item(h === h12)}>{p2(h)}</button>)}
            </div>
            <div ref={mins} role="listbox" aria-label="Minute" className="flex h-40 flex-col gap-0.5 overflow-y-auto pr-0.5">
              {Array.from({ length: 60 }, (_, i) => i).map((m) => <button key={m} type="button" role="option" aria-selected={m === mi} onClick={() => wheel(h12, m, pm)} className={item(m === mi)}>{p2(m)}</button>)}
            </div>
            <div role="listbox" aria-label="AM or PM" className="flex flex-col gap-0.5">
              {['AM', 'PM'].map((l) => <button key={l} type="button" role="option" aria-selected={(l === 'PM') === pm} onClick={() => wheel(h12, mi, l === 'PM')} className={item((l === 'PM') === pm)}>{l}</button>)}
            </div>
          </div>
          {tz && <p className="mt-2 text-xs text-muted">Time zone: {tzLabel(tz)}</p>}
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            {clearable ? <button type="button" onClick={() => { onChange(''); close() }} className="cursor-pointer rounded-md px-2 py-1 text-sm text-muted hover:bg-hover hover:text-ink">Clear</button> : <span />}
            <button type="button" onClick={confirm} className="h-8 cursor-pointer rounded-md bg-primary px-3.5 text-sm font-medium text-white hover:bg-primary-hover">OK</button>
          </div>
        </Popover>
      )}
    </>
  )
}

/** 12-hour clock + AM/PM → 24-hour hour. */
function p14(h12: number, pm: boolean) { return (h12 % 12) + (pm ? 12 : 0) }
