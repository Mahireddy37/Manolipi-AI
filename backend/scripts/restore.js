// Restore an encrypted backup into a SEPARATE, EMPTY database. Run:
//   npm run restore -- --file ../backups/mindflow-....mfbak --confirm-isolated [--init]
//   env: RESTORE_DATABASE_URL (the target), BACKUP_PASSPHRASE
// Safety: refuses when the target is the production database (DATABASE_URL / DATABASE_URL_DIRECT, by host + database),
// when --confirm-isolated is missing, and when the target already contains user data. It only ever INSERTs.
//   --init  applies database/schema.sql and the migrations first (target must be a fresh Postgres that already has the
//           `auth` schema, e.g. a new Supabase project, or database/tests/supabase_stub.sql for a plain Postgres).
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'
import { decrypt, restoreSnapshot } from './lib/backup-core.js'

const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const file = args.includes('--file') ? args[args.indexOf('--file') + 1] : null
const target = process.env.RESTORE_DATABASE_URL
const pass = process.env.BACKUP_PASSPHRASE
if (!file || !target || !pass) { console.error('Usage: npm run restore -- --file <backup.mfbak> --confirm-isolated [--init]\nNeeds RESTORE_DATABASE_URL and BACKUP_PASSPHRASE in the environment.'); process.exit(1) }
if (!flag('--confirm-isolated')) { console.error('Refusing: pass --confirm-isolated to confirm RESTORE_DATABASE_URL is a separate, disposable database.'); process.exit(1) }

const where = (u) => { try { const x = new URL(u); return `${x.hostname}${x.pathname}`.toLowerCase() } catch { return u } }
const projectRef = (u) => { try { const x = new URL(u); return (/db\.([a-z0-9]+)\.supabase\.co/.exec(x.hostname)?.[1] ?? /^postgres\.([a-z0-9]+)$/.exec(decodeURIComponent(x.username))?.[1] ?? '').toLowerCase() } catch { return '' } }
for (const prod of [process.env.DATABASE_URL, process.env.DATABASE_URL_DIRECT].filter(Boolean)) {
  const same = where(prod) === where(target) || (projectRef(prod) && projectRef(prod) === projectRef(target))
  if (same) { console.error('Refusing: RESTORE_DATABASE_URL points at the production database.'); process.exit(1) }
}

const snap = JSON.parse(decrypt(await readFile(resolve(file)), pass).toString('utf8'))
const client = new pg.Client({ connectionString: target, ssl: /localhost|127\.0\.0\.1/.test(target) ? false : { rejectUnauthorized: false } })
await client.connect()
try {
  if (flag('--init')) {
    const db = resolve(import.meta.dirname, '../../database')
    await client.query(await readFile(resolve(db, 'schema.sql'), 'utf8'))
    for (const m of (await readdir(resolve(db, 'migrations'))).filter((f) => f.endsWith('.sql')).sort()) await client.query(await readFile(resolve(db, 'migrations', m), 'utf8'))
    console.log('schema and migrations applied to the target')
  }
  const report = await restoreSnapshot(client, snap)
  for (const r of report) console.log(`${r.match ? 'OK  ' : 'FAIL'} ${r.table.padEnd(24)} expected ${r.expected} restored ${r.restored}`)
  if (report.some((r) => !r.match)) { console.error('Verification failed.'); process.exitCode = 2 } else console.log(`restore verified: ${report.length} tables match the backup (created ${snap.createdAt})`)
} finally {
  await client.end()
}
