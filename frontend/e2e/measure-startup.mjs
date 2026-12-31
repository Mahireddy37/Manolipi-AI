// Measures how long a returning, signed-in user waits when opening Manolipi: `npm run measure:startup`.
// It builds the production bundle against a local stand-in for Supabase and serves it with Vercel's routing, cache headers and
// compression, so the browser's real HTTP cache is in play (page.route(), used by the e2e suite, switches that cache off).
// Delays are injected on purpose: network round trip, token refresh, database reads, and an assistant backend that never answers.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { FakeSupabase } from './fakeSupabase.ts'

const SITE = 4180, DB = 4181, API = 4182
const RUNS = Number(process.env.RUNS ?? 3)
const RTT = 40, AUTH_MS = 700, REST_MS = 250
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

process.env.VITE_SUPABASE_URL = `http://localhost:${DB}`
process.env.VITE_SUPABASE_ANON_KEY = 'e2e-anon-key'
process.env.VITE_API_BASE_URL = `http://localhost:${API}`
const outDir = process.env.DIST ?? 'dist-measure', ssrDir = 'dist-measure-prerender'
if (!process.env.SKIP_BUILD) {
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
await build({ logLevel: 'error', build: { ssr: 'src/app/prerender.tsx', outDir: ssrDir, emptyOutDir: true } })
execFileSync(process.execPath, ['scripts/prerender.mjs', outDir, ssrDir], { stdio: 'inherit' })
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }
const zipped = new Map()
let rtt = RTT
http.createServer(async (req, res) => {
  await sleep(rtt)
  const path = req.url.split(/[?#]/)[0]
  let file = path === '/' ? '/index.html' : path
  if (!extname(file)) file = existsSync(join(outDir, `${file}.html`)) ? `${file}.html` : '/app.html'
  const full = join(outDir, file)
  if (!existsSync(full) || !statSync(full).isFile()) { res.writeHead(404); return res.end() }
  if (!zipped.has(full)) zipped.set(full, gzipSync(readFileSync(full)))
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip', 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : file.endsWith('.png') ? 'public, max-age=86400' : 'public, max-age=0, must-revalidate' })
  res.end(zipped.get(full))
}).listen(SITE)

const sb = new FakeSupabase()
let authMs = 0, restMs = 0
const requests = []
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c)
  const auth = req.url.startsWith('/auth/')
  if (req.method !== 'OPTIONS') requests.push(`${req.method} ${req.url.split('?')[0]}`)
  if (req.method !== 'OPTIONS') await sleep(auth ? authMs : restMs)
  // The route object the e2e fake expects from Playwright, on top of a plain HTTP request.
  await sb.handle({
    request: () => ({ url: () => `http://localhost:${DB}${req.url}`, method: () => req.method, headers: () => req.headers, postData: () => Buffer.concat(chunks).toString() || null }),
    fulfill: ({ status, headers, body }) => { res.writeHead(status, headers); res.end(body ?? '') },
    abort: () => res.destroy(),
  })
}).listen(DB)
const backend = http.createServer(() => { /* asleep: accepts the connection and never answers */ }).listen(API)

const user = sb.addUser('a@example.test')
const day = new Date().toISOString().slice(0, 10)
for (let i = 0; i < 300; i++) {
  const id = (n) => `${n}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
  const at = new Date(Date.now() - i * 60000).toISOString()
  sb.rows('notes').push({ id: id(3), workspace_id: user.workspaceId, folder_id: null, title: `Cached note ${i}`, content_json: { type: 'doc', content: [{ type: 'paragraph', attrs: { blockId: `b${i}` }, content: [{ type: 'text', text: 'Lorem ipsum dolor sit amet. '.repeat(40) }] }] }, plain_text: 'Lorem ipsum dolor sit amet. '.repeat(40), favorite: false, pinned: false, ai_excluded: false, revision: 1, created_at: at, updated_at: at, archived_at: null, deleted_at: null })
  sb.rows('tasks').push({ id: id(4), workspace_id: user.workspaceId, title: `Cached task ${i}`, description: '', status: 'backlog', priority: 'medium', due_date: i < 8 ? day : null, due_time: null, timezone: 'Asia/Kolkata', note_id: null, source_block_id: null, source_text: null, created_at: at, completed_at: null })
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL })
const context = await browser.newContext()
await context.addInitScript(() => {
  const m = (window.__m = { cls: 0, texts: [] })
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) m.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
  const on = (s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
  const look = () => {
    const now = performance.now()
    if (!m.shell && on('aside nav')) m.shell = now
    const text = m.shell && document.querySelector('main')?.textContent || '' // not innerText: that forces a layout on every frame
    if (!m.content && /Cached (note|task) \d/.test(text)) { m.content = now; return }
    if (!m.shell && /Loading…/.test(document.getElementById('root')?.textContent ?? '')) m.loader = true
    requestAnimationFrame(look)
  }
  look()
})
const first = await context.newPage()
await first.goto(`http://localhost:${SITE}/login`)
await first.getByLabel('Email').fill('a@example.test')
await first.getByLabel('Password', { exact: true }).fill('Password123!')
await first.getByRole('button', { name: 'Sign in', exact: true }).click()
await first.getByText('Cached note 0').first().waitFor()
await sleep(4000) // page chunks warmed, everything synced
await first.close()

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
async function measure(name, { path = '/', expired = false, auth = AUTH_MS, rest = REST_MS, net = RTT, cpu = 1, cold = false, count = false } = {}) {
  const got = []
  for (let i = 0; i < RUNS; i++) {
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
    if (cold) await cdp.send('Network.clearBrowserCache')
    authMs = 0; restMs = 0; rtt = 0
    if (expired) {
      await page.goto(`http://localhost:${SITE}/privacy-policy`) // same storage, no auth client running
      await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /-auth-token$/.test(x)); localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), expires_at: 1, expires_in: 0 })) })
      if (cold) await cdp.send('Network.clearBrowserCache')
    }
    authMs = auth; restMs = rest; rtt = net; requests.length = 0
    await page.goto(`http://localhost:${SITE}${path}`)
    await page.waitForFunction(() => window.__m.content, null, { timeout: 30000, polling: 50 })
    if (count && i === 0) await sleep(5000) // the background sync has finished (request counts are the same every run)
    got.push({ ...(await page.evaluate(() => window.__m)), full: i === 0, requests: requests.length, authRequests: requests.filter((r) => r.includes('/auth/')).length, writes: requests.filter((r) => /^(POST|PATCH|DELETE) \/rest/.test(r)).length })
    await page.close()
  }
  const pick = (k) => Math.round(median(got.map((g) => g[k])))
  const settled = got.find((g) => g.full)
  console.log(`| ${name} | ${pick('shell')} ms | ${pick('content')} ms | ${got.some((g) => g.loader) ? 'yes' : 'no'} | ${count ? `${settled.cls.toFixed(3)} | ${settled.authRequests} | ${settled.writes} | ${settled.requests}` : ' | | | '} |`)
}
console.log('| Scenario | Shell visible | Cached content | Full-screen loader | Layout shift | Auth requests | DB writes | All requests |\n|---|---|---|---|---|---|---|---|')
await measure('Open "/", token still valid', { count: true })
await measure('Open "/", token expired (return after 1 h)', { expired: true, count: true })
await measure('Open /tasks/all, token expired', { path: '/tasks/all', expired: true })
await measure('Token expired, slow auth (3 s) and database (1 s)', { expired: true, auth: 3000, rest: 1000 })
await measure('Token expired, auth unanswered for 8 s', { expired: true, auth: 8000 })
await measure('Token expired, 4x slower CPU, 150 ms round trip', { expired: true, cpu: 4, net: 150 })
await measure('Token expired, empty HTTP cache (after a deploy), 150 ms round trip', { expired: true, cold: true, net: 150 })
await browser.close()
backend.closeAllConnections()
process.exit(0)
