// Runs a frontend command (vite dev / build) against the STAGING Supabase project. Reads STAGING_* from the root .env only.
//   node scripts/staging.mjs vite --port 5174 --strictPort     |     node scripts/staging.mjs vite build
// Values are passed to the child as process variables (they take precedence over frontend/.env) and are never printed or written.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let text
try { text = readFileSync(path.join(root, '.env'), 'utf8') } catch { console.error('Root .env not found.'); process.exit(1) }
const v = Object.fromEntries(text.split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]))
const url = (v.STAGING_SUPABASE_URL || '').replace(/\/+$/, '')
const key = v.STAGING_SUPABASE_ANON_KEY || ''
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) || key.length < 20) { console.error('STAGING_SUPABASE_URL / STAGING_SUPABASE_ANON_KEY missing in the root .env.'); process.exit(1) }
if (/^sb_secret_/.test(key)) { console.error('That is a secret key; use the public key.'); process.exit(1) }
if (url === (v.SUPABASE_URL || '').replace(/\/+$/, '') || url === (v.VITE_SUPABASE_URL || '').replace(/\/+$/, '')) { console.error('Staging URL equals production. Refusing.'); process.exit(1) }
const args = process.argv.slice(2)
if (!args.length) { console.error('Usage: node scripts/staging.mjs vite [args]'); process.exit(1) }
const env = { ...process.env, VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key, VITE_API_BASE_URL: 'http://localhost:8001' }
const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/vite/bin/vite.js')
const child = spawn(process.execPath, args[0] === 'vite' ? [bin, ...args.slice(1)] : args, { stdio: 'inherit', env, cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') })
child.on('exit', (c) => process.exit(c ?? 0))
