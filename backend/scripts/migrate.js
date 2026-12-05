// Applies database/migrations/*.sql in order, once each (tracked in public._mindflow_migrations). Additive only.
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import pg from 'pg'

const url = process.env.DATABASE_URL_DIRECT && process.env.USE_DIRECT === '1' ? process.env.DATABASE_URL_DIRECT : process.env.DATABASE_URL
if (!url || /[<>]/.test(url)) { console.error('DATABASE_URL is not set in .env'); process.exit(1) }
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/migrations')
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  await client.query('create table if not exists public._mindflow_migrations (name text primary key, applied_at timestamptz not null default now())')
  const done = new Set((await client.query('select name from public._mindflow_migrations')).rows.map((r) => r.name))
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) { console.log(`skip   ${f}`); continue }
    await client.query('begin')
    try {
      await client.query(await readFile(path.join(dir, f), 'utf8'))
      await client.query('insert into public._mindflow_migrations (name) values ($1)', [f])
      await client.query('commit')
      console.log(`applied ${f}`)
    } catch (e) { await client.query('rollback'); throw e }
  }
  await client.query("notify pgrst, 'reload schema'")
} finally { await client.end() }
