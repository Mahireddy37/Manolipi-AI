// Runs e2e/live.spec.ts against the STAGING Supabase project only. Credentials come from the git-ignored root .env and are never printed.
//   npm run e2e:staging
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const load = (f) => { try { return Object.fromEntries(readFileSync(path.join(root, f), 'utf8').split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')])) } catch { return {} } }
const prod = load('.env')
const s = prod // STAGING_* are read from the root .env only
const alias = { E2E_USER_A: 'TEST_USER_1_EMAIL', E2E_PASS_A: 'TEST_USER_1_PASSWORD', E2E_USER_B: 'TEST_USER_2_EMAIL', E2E_PASS_B: 'TEST_USER_2_PASSWORD' }
const a = Object.fromEntries(Object.entries(alias).map(([k, n]) => [k, process.env[k] || prod[k] || prod[n] || '']))
const url = (s.STAGING_SUPABASE_URL || '').replace(/\/+$/, '')
if (!url || !s.STAGING_SUPABASE_ANON_KEY) { console.error('STAGING_SUPABASE_URL / STAGING_SUPABASE_ANON_KEY missing in the root .env.'); process.exit(1) }
if (prod.SUPABASE_URL && prod.SUPABASE_URL.replace(/\/+$/, '') === url) { console.error('Staging URL equals production. Refusing.'); process.exit(1) }
for (const k of ['E2E_USER_A', 'E2E_PASS_A', 'E2E_USER_B', 'E2E_PASS_B']) if (!a[k]) { console.error(`${k} is not set (add it to the root .env or the shell environment)`); process.exit(1) }
if (a.E2E_USER_A === a.E2E_USER_B) { console.error('Accounts A and B must differ.'); process.exit(1) }
const env = { ...process.env, ...a, E2E_LIVE: '1', VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: s.STAGING_SUPABASE_ANON_KEY, VITE_API_BASE_URL: 'http://localhost:8001' }
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['playwright', 'test', 'e2e/live.spec.ts', ...process.argv.slice(2)], { stdio: 'inherit', env, shell: process.platform === 'win32' })
process.exit(r.status ?? 1)
