// Read-only: compares calendar_holidays with a reference list (default: database/data/holidays_central_2026.csv, the 17
// Central Government closed holidays of DoPT O.M. F.No.12/2/2023-JCA dated 03.07.2025 as re-published by StaffNews).
// Run: npm run verify:holidays [-- --csv <file>]. Exit code 2 when a reference date has no public holiday in the database.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'

const args = process.argv.slice(2)
const csv = args.includes('--csv') ? args[args.indexOf('--csv') + 1] : resolve(import.meta.dirname, '../../database/data/holidays_central_2026.csv')
const [, ...lines] = (await readFile(csv, 'utf8')).trim().split(/\r?\n/)
const ref = lines.map((l) => { const [date, name, category] = l.split(','); return { date, name, category } })

const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
let bad = 0
try {
  for (const r of ref) {
    const { rows } = await c.query("select name, category, verification_status from public.calendar_holidays where holiday_date = $1 and state is null and category = $2", [r.date, r.category])
    const ok = rows.length > 0
    if (!ok) bad++
    const near = ok ? '' : (await c.query("select to_char(holiday_date,'YYYY-MM-DD') d, name from public.calendar_holidays where state is null and category='public_holiday' and holiday_date between $1::date - 3 and $1::date + 3", [r.date])).rows.map((x) => `${x.d} ${x.name}`).join('; ')
    console.log(`${ok ? 'OK      ' : 'MISMATCH'} ${r.date} ${r.name}${ok ? ` -> ${rows[0].name} (${rows[0].verification_status})` : `  database has nearby: ${near || 'nothing'}`}`)
  }
} finally {
  await c.end()
}
console.log(`\n${ref.length - bad}/${ref.length} reference holidays match`)
process.exit(bad ? 2 : 0)
