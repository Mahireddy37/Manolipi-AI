// Runs the reminder push worker. One pass by default (for cron); `--loop` repeats every minute.
//   env: DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https: contact for the push services)
//   optional: SUPABASE_URL + SUPABASE_ANON_KEY (public values) so devices can confirm they received each push
//   Generate keys once with: npm run push:keys   (keep the private key secret; the public key also goes in VITE_VAPID_PUBLIC_KEY)
import pg from 'pg'
import { runPass } from '../src/pushworker.js'
import { makePushSender } from '../src/pushsender.js'

const { DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env
const missing = ['DATABASE_URL', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'].filter((k) => !process.env[k] || /[<>]/.test(process.env[k]))
if (missing.length) { console.error(`Missing configuration: ${missing.join(', ')}`); process.exit(1) }
const sender = makePushSender({ publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT })
const loop = process.argv.includes('--loop')
const base = (process.env.SUPABASE_URL || '').replace(/\/+$/, '')
const receipt = /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base) && process.env.SUPABASE_ANON_KEY ? { url: `${base}/rest/v1/rpc/record_push_receipt`, key: process.env.SUPABASE_ANON_KEY } : null

async function once() {
  const db = new pg.Client({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await db.connect()
  try { console.log(new Date().toISOString(), JSON.stringify(await runPass({ db, sender, receipt }))) } finally { await db.end() }
}
do {
  try { await once() } catch (e) { console.error('pass failed:', e?.message); if (!loop) process.exit(1) }
  if (loop) await new Promise((r) => setTimeout(r, 60_000))
} while (loop)
