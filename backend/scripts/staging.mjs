// Runs a backend command against the STAGING Supabase project without touching the production .env.
//   node scripts/staging.mjs src/server.js        (see npm run start:staging / dev:staging)
// Reads STAGING_SUPABASE_URL and STAGING_SUPABASE_ANON_KEY from the root .env. Values are never printed.
// Production-only secrets (service role, DB connection strings, JWKS) are blanked for the child process so it cannot reach production.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// STAGING_* values are read from the root .env only.
let text = ''
try { text = readFileSync(path.join(root, '.env'), 'utf8') } catch { /* handled below */ }
if (!/^\s*STAGING_SUPABASE_URL\s*=/m.test(text)) { console.error('STAGING_SUPABASE_URL not found in the root .env.'); process.exit(1) }
const vars = Object.fromEntries(text.split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]))
const url = (vars.STAGING_SUPABASE_URL || '').replace(/\/+$/, '')
const key = vars.STAGING_SUPABASE_ANON_KEY || ''
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) || key.length < 20) { console.error('STAGING_SUPABASE_URL / STAGING_SUPABASE_ANON_KEY missing in the root .env.'); process.exit(1) }
if (/^sb_secret_/.test(key)) { console.error('That is a secret key. Use the public (anon/publishable) key only.'); process.exit(1) }
try {
  const prod = readFileSync(path.join(root, '.env'), 'utf8').match(/^SUPABASE_URL=(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '')
  if (prod && prod === url) { console.error('Staging URL equals the production URL. Refusing.'); process.exit(1) }
} catch { /* no production .env to compare against */ }

const args = process.argv.slice(2)
if (!args.length) { console.error('Usage: node scripts/staging.mjs <script> [args]'); process.exit(1) }
const env = {
  ...process.env,
  APP_ENV: 'staging', SUPABASE_URL: url, SUPABASE_ANON_KEY: key,
  SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_JWKS_URL: '', DATABASE_URL: '', DATABASE_URL_DIRECT: '',
  PORT: process.env.STAGING_PORT || '8001', CORS_ORIGIN: process.env.STAGING_CORS_ORIGIN || 'http://localhost:5174',
}
console.log(`[staging] backend on port ${env.PORT}, CORS ${env.CORS_ORIGIN}, project ${url.slice(8, 12)}…`)
const child = spawn(process.execPath, ['--env-file=../.env', ...args], { stdio: 'inherit', env })
child.on('exit', (c) => process.exit(c ?? 0))
