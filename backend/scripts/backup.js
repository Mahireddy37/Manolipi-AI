// Encrypted, read-only logical backup. Run: npm run backup   (add -- --dry-run to only count rows)
//   env: DATABASE_URL (required), BACKUP_PASSPHRASE (>= 12 chars, required unless --dry-run), BACKUP_DIR (default ../backups), BACKUP_KEEP (default 14)
// The file holds user data and password hashes, so it is AES-256-GCM encrypted, written with mode 0600 and git-ignored.
// It never modifies the database. See docs/BACKUP_AND_RECOVERY.md for scheduling and restore.
import { chmod, mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'
import { encrypt, exportSnapshot } from './lib/backup-core.js'

const dry = process.argv.includes('--dry-run')
const url = process.env.DATABASE_URL
if (!url || /[<>]/.test(url)) { console.error('DATABASE_URL is not set in .env'); process.exit(1) }
const pass = process.env.BACKUP_PASSPHRASE
if (!dry && (!pass || pass.length < 12)) { console.error('Set BACKUP_PASSPHRASE (at least 12 characters) to encrypt the backup.'); process.exit(1) }

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
try {
  const snap = await exportSnapshot(client)
  for (const [t, m] of Object.entries(snap.manifest)) console.log(`${t.padEnd(24)} ${m.count}`)
  if (dry) { console.log('dry run: nothing written'); process.exit(0) }
  const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : resolve(import.meta.dirname, '../../backups')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = resolve(dir, `mindflow-${snap.createdAt.replace(/[:.]/g, '-')}.mfbak`)
  await writeFile(file, encrypt(Buffer.from(JSON.stringify(snap)), pass), { mode: 0o600 })
  await chmod(file, 0o600).catch(() => {})
  console.log(`written ${file} (encrypted)`)
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP ?? 14))
  const old = (await readdir(dir)).filter((f) => /^mindflow-.*\.mfbak$/.test(f)).sort().slice(0, -keep)
  for (const f of old) { await unlink(resolve(dir, f)); console.log(`pruned ${f}`) }
} finally {
  await client.end()
}
