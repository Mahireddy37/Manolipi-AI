// Server-side validation of everything the model returns. The model is never trusted: citations must match retrieved
// records and proposals must pass a strict schema before they are stored or shown.
import { secretValues } from './config.js'
import { DATE_RE } from './db.js'
import { NOT_FOUND, OFF_TOPIC, SYSTEM_PROMPT } from './prompt.js'
import { redactSecrets } from './sanitize.js'

const TAG = '<proposals>'
const END = '</proposals>'

/** Wraps a delta stream; hides the <proposals> block from the user-visible text while still capturing it. */
export class ProposalFilter {
  constructor() { this.buf = ''; this.hidden = false; this.raw = '' }
  push(chunk) {
    this.raw += chunk
    if (this.hidden) return ''
    this.buf += chunk
    const i = this.buf.indexOf(TAG)
    if (i >= 0) { const out = this.buf.slice(0, i); this.hidden = true; this.buf = ''; return out }
    // hold back a trailing fragment that could still become "<proposals>"
    let keep = 0
    for (let k = Math.min(TAG.length - 1, this.buf.length); k > 0; k--) {
      if (TAG.startsWith(this.buf.slice(-k))) { keep = k; break }
    }
    const out = this.buf.slice(0, this.buf.length - keep)
    this.buf = this.buf.slice(this.buf.length - keep)
    return out
  }
  flush() { const out = this.hidden ? '' : this.buf; this.buf = ''; return out }
}

export function splitProposals(raw) {
  const i = raw.indexOf(TAG)
  if (i < 0) return { text: raw.trim(), json: null }
  const j = raw.indexOf(END, i)
  return { text: raw.slice(0, i).trim(), json: raw.slice(i + TAG.length, j >= 0 ? j : undefined).trim() }
}

const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly']
const PRIORITIES = ['low', 'medium', 'high']
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function validDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
export const validTime = (s) => typeof s === 'string' && TIME_RE.test(s)

/** Strict schema check of the model's proposal block. Anything malformed is dropped, never repaired by guessing. */
export function parseProposals(json, { timezone, noteId = null }) {
  if (!json) return []
  let arr
  try { arr = JSON.parse(json) } catch { return [] }
  if (!Array.isArray(arr)) return []
  const out = []
  for (const p of arr.slice(0, 5)) {
    if (!p || typeof p !== 'object') continue
    const intent = p.intent === 'create_task' || p.intent === 'create_reminder' ? p.intent : null
    const title = typeof p.title === 'string' ? redactSecrets(p.title).replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    if (!intent || !title) continue
    const date = validDate(p.date) ? p.date : null
    const time = validTime(p.time) ? p.time : null
    const repeat = REPEATS.includes(p.repeat) ? p.repeat : 'none'
    const priority = PRIORITIES.includes(p.priority) ? p.priority : 'medium'
    if (intent === 'create_reminder' && (!date || !time)) continue // a reminder needs both; the model must ask instead
    out.push({
      intent,
      title,
      proposed_date: date,
      proposed_time: intent === 'create_task' && !date ? null : time,
      needs_meridiem: !!p.ambiguous_time && !!time,
      repeat: intent === 'create_task' ? 'none' : repeat,
      priority,
      timezone,
      note_id: noteId,
    })
  }
  return out
}

/**
 * Keeps only citations that exist in the retrieved set, renumbers them [1..n] by first use, and returns the sources
 * actually cited. Unknown references are removed from the text, never shown.
 */
export function validateCitations(text, sources) {
  const byRef = new Map(sources.map((s) => [s.ref, s]))
  const order = []
  // Accepts [S1], [S1][T2] and grouped forms like [S1, T2] or [S1; S2]. Unknown refs are dropped.
  const out = text.replace(/(\s?)\[((?:[STERCUDHK]\d+)(?:\s*[,;]\s*[STERCUDHK]\d+)*)\]/g, (_m, sp, group) => {
    const nums = group.split(/\s*[,;]\s*/).filter((ref) => byRef.has(ref)).map((ref) => {
      if (!order.includes(ref)) order.push(ref)
      return order.indexOf(ref) + 1
    })
    return nums.length ? `${sp}${[...new Set(nums)].map((n) => `[${n}]`).join('')}` : ''
  })
  const cited = order.map((ref, i) => {
    const { key: _key, ...rest } = byRef.get(ref)
    return { ...rest, ref: String(i + 1) }
  })
  return { text: out.replace(/[ \t]+\n/g, '\n').trim(), sources: cited }
}

/** Blocks answers that leak secrets or the system prompt. */
export function leakCheck(text, cfg) {
  for (const s of secretValues(cfg)) if (text.includes(s)) return true
  const lower = text.toLowerCase()
  return lower.includes(SYSTEM_PROMPT.slice(0, 80).toLowerCase()) || lower.includes('backend rules (fixed by')
}

export { NOT_FOUND, OFF_TOPIC }
