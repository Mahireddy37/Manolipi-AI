// Idempotent import of Indian holidays/festivals into public.calendar_holidays. Run: npm run import:holidays
//   --dry-run          parse and print counts, write nothing
//   --csv <file>       also import an OFFICIAL list (gazette / state notification). Columns:
//                      date,name,category,state,name_hi,name_te,description,source_url
//                      Rows from a CSV are stored as verification_status 'official' and replace a nationwide
//                      third-party row for the same date + name.
// Network use: two public iCalendar downloads per run (English + Hindi names). The app itself never calls them -
// it reads the cached rows from the database. Dates come from the feed only, never from an LLM.
import { readFile } from 'node:fs/promises'
import pg from 'pg'

const FEED = (lang) => `https://calendar.google.com/calendar/ical/${lang}.indian%23holiday%40group.v.calendar.google.com/public/basic.ics`
const SOURCE = 'Google Calendar public feed: Holidays in India'
const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const csvPath = args.includes('--csv') ? args[args.indexOf('--csv') + 1] : null

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '')
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
const unesc = (s) => s.replace(/\\n/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\')

export function parseIcs(text) {
  const out = []
  const flat = text.replace(/\r?\n[ \t]/g, '')
  for (const block of flat.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0]
    const get = (k) => (new RegExp(`^${k}[^:\\n]*:(.*)$`, 'm').exec(body)?.[1] ?? '').trim()
    const start = get('DTSTART')
    if (!/^\d{8}$/.test(start)) continue // all-day (date-only) entries only
    out.push({ uid: get('UID'), date: iso(start), name: unesc(get('SUMMARY')), desc: unesc(get('DESCRIPTION')) })
  }
  return out
}

export function classify(name, desc) {
  if (/^public holiday/i.test(desc)) return 'public_holiday'
  if (/birthday|martyrdom|anniversary|\beve\b/i.test(name)) return 'observance'
  return 'festival'
}

const key = (state, date, name) => `IN|${state ?? ''}|${date}|${norm(name)}`

async function fetchFeed(lang) {
  const res = await fetch(FEED(lang), { redirect: 'follow' })
  if (!res.ok) throw new Error(`Feed ${lang} failed: HTTP ${res.status}`)
  return parseIcs(await res.text())
}

function csvRows(text) {
  const rows = []
  let row = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); if (row.some((x) => x.trim())) rows.push(row) }
  const [head, ...body] = rows
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}

const records = new Map() // dedupe_key -> row
const [en, hi] = await Promise.all([fetchFeed('en'), fetchFeed('hi')])
// The two feeds use different UIDs, so a Hindi name is attached only when it is unambiguous: exactly one entry on that
// date in each feed, and the Hindi text really is Devanagari. Anything else stays English (no guessed translations).
const byDate = (list) => list.reduce((m, e) => m.set(e.date, [...(m.get(e.date) ?? []), e]), new Map())
const enByDate = byDate(en)
const hiByDate = byDate(hi)
const hiFor = (e) => {
  const a = enByDate.get(e.date)
  const b = hiByDate.get(e.date)
  return a?.length === 1 && b?.length === 1 && /[ऀ-ॿ]/.test(b[0].name) ? b[0].name : undefined
}
for (const e of en) {
  const category = classify(e.name, e.desc)
  const tr = {}
  const h = hiFor(e)
  if (h) tr.hi = h
  const k = key(null, e.date, e.name)
  // A festival that is also a public holiday is one record: the public-holiday category wins.
  if (records.get(k)?.category === 'public_holiday') continue
  records.set(k, {
    holiday_date: e.date, name: e.name, category, state: null, description: null, translations: tr,
    source_name: SOURCE, source_url: FEED('en'), verification_status: /tentative/i.test(e.desc) ? 'tentative' : 'third_party', dedupe_key: k,
  })
}

// "Janmashtami (Smarta)" next to "Janmashtami" on the same day is the same observance: keep the base name only.
for (const [k, r] of [...records]) {
  const base = r.name.replace(/\s*\([^)]*\)\s*$/, '')
  if (base !== r.name && records.has(key(r.state, r.holiday_date, base))) records.delete(k)
}

if (csvPath) {
  for (const r of csvRows(await readFile(csvPath, 'utf8'))) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !r.name || !['public_holiday', 'festival', 'restricted', 'observance'].includes(r.category)) {
      console.warn('skip invalid CSV row:', JSON.stringify(r))
      continue
    }
    const state = r.state || null
    const tr = {}
    if (r.name_hi) tr.hi = r.name_hi
    if (r.name_te) tr.te = r.name_te
    const k = key(state, r.date, r.name)
    records.delete(key(null, r.date, r.name)) // an official row replaces the nationwide third-party row
    records.set(k, {
      holiday_date: r.date, name: r.name, category: r.category, state, description: r.description || null, translations: tr,
      source_name: 'Official notification (CSV import)', source_url: r.source_url || null, verification_status: 'official', dedupe_key: k,
    })
  }
}

const rows = [...records.values()]
const byYear = {}
for (const r of rows) byYear[r.holiday_date.slice(0, 4)] = (byYear[r.holiday_date.slice(0, 4)] ?? 0) + 1
console.log(`parsed ${rows.length} records`, byYear)
if (dry) { console.log('dry run: nothing written'); process.exit(0) }

const url = process.env.DATABASE_URL_DIRECT && process.env.USE_DIRECT === '1' ? process.env.DATABASE_URL_DIRECT : process.env.DATABASE_URL
if (!url || /[<>]/.test(url)) { console.error('DATABASE_URL is not set in .env'); process.exit(1) }
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  await client.query('begin')
  let n = 0
  for (const r of rows) {
    await client.query(
      `insert into public.calendar_holidays (holiday_date, name, category, country, state, description, translations, source_name, source_url, verification_status, dedupe_key)
       values ($1,$2,$3,'IN',$4,$5,$6,$7,$8,$9,$10)
       on conflict (dedupe_key) do update set category = excluded.category, description = excluded.description, translations = excluded.translations,
         source_name = excluded.source_name, source_url = excluded.source_url, verification_status = excluded.verification_status`,
      [r.holiday_date, r.name, r.category, r.state, r.description, JSON.stringify(r.translations), r.source_name, r.source_url, r.verification_status, r.dedupe_key],
    )
    n++
  }
  await client.query('commit')
  const total = (await client.query('select count(*)::int c from public.calendar_holidays')).rows[0].c
  await client.query("notify pgrst, 'reload schema'")
  console.log(`upserted ${n} records; table now holds ${total}`)
} catch (e) {
  await client.query('rollback')
  throw e
} finally {
  await client.end()
}
