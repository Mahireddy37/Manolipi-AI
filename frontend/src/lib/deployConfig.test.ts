// Deployment routing is configuration, so it is pinned by tests: a deep link such as /auth/confirm must reach index.html
// (Vercel's own 404 otherwise; it gets the app shell, "/" the prerendered landing page), the service worker must stay cacheable-never, and production auth links must never use localhost.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const FRONTEND = resolve(__dirname, '../..')
const read = (...p: string[]) => readFileSync(resolve(FRONTEND, ...p), 'utf8')
const configs = { 'frontend/vercel.json': JSON.parse(read('vercel.json')), 'vercel.json (repo root)': JSON.parse(read('..', 'vercel.json')) }

const routes = [...read('src/app/App.tsx').matchAll(/<Route[^>]*\spath="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*')
const concrete = (p: string) => ('/' + p.replace(/^\//, '')).replace(/:[A-Za-z]+/g, 'abc')
const matches = (source: string, url: string) => new RegExp('^' + source.replace(/\(\.\*\)/g, '(.*)') + '$').test(url)

describe('Vercel SPA routing', () => {
  it('the router really registers the auth routes under test', () => {
    for (const r of ['/auth/confirm', '/update-password', '/reset-password', '/login', '/register']) expect(routes).toContain(r)
    expect(routes.length).toBeGreaterThanOrEqual(15)
  })
  for (const [name, cfg] of Object.entries(configs) as [string, { rewrites: { source: string; destination: string }[]; headers: { source: string; headers: { key: string; value: string }[] }[] }][]) {
    describe(name, () => {
      it('serves the prerendered landing page at "/" and the app shell for every application route (and a deep link)', () => {
        // Vercel serves files before rewrites, so the most specific rewrite must come first.
        expect(cfg.rewrites[0]).toEqual({ source: '/', destination: '/index.html' })
        const rw = cfg.rewrites.find((r) => r.destination === '/app.html')!
        expect(rw).toBeTruthy()
        for (const r of [...routes, '/auth/confirm', '/notes/3f6c2b0e-0000-4000-8000-000000000000', '/tasks/today']) expect(matches(rw.source, concrete(r)), r).toBe(true)
      })
      it('serves the prerendered legal pages at their public URLs, before the app-shell catch-all', () => {
        const i = (d: string) => cfg.rewrites.findIndex((r) => r.destination === d)
        expect(cfg.rewrites).toContainEqual({ source: '/privacy-policy', destination: '/privacy-policy.html' })
        expect(cfg.rewrites).toContainEqual({ source: '/terms-and-conditions', destination: '/terms-and-conditions.html' })
        expect(i('/privacy-policy.html')).toBeLessThan(i('/app.html'))
        expect(i('/terms-and-conditions.html')).toBeLessThan(i('/app.html'))
      })
      it('caches hashed build assets for a year and makes HTML revalidate, so a deploy reaches users at once', () => {
        expect(cfg.headers.find((h) => h.source === '/assets/(.*)')!.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' })
        expect(cfg.headers.find((h) => h.source === '/')!.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' })
      })
      it('keeps the service worker uncached so a new version always reaches users', () => {
        expect(cfg.headers.find((h) => h.source === '/sw.js')!.headers).toContainEqual({ key: 'Cache-Control', value: 'no-cache' })
      })
      it('keeps the security headers', () => {
        const all = cfg.headers.find((h) => h.source === '/(.*)')!.headers.map((h) => h.key)
        expect(all).toEqual(expect.arrayContaining(['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy']))
      })
    })
  }
  it('the repo-root config builds the frontend folder, for a Vercel project whose Root Directory is the repository root', () => {
    const root = configs['vercel.json (repo root)'] as unknown as Record<string, string>
    expect(root.outputDirectory).toBe('frontend/dist')
    expect(root.buildCommand).toMatch(/frontend/)
    expect(root.installCommand).toMatch(/frontend/)
  })
  it('public/sw.js is a real file (served before any rewrite) and the Netlify-style fallback is kept for other hosts', () => {
    expect(read('public/sw.js')).toMatch(/addEventListener\('push'/)
    expect(read('public/_redirects')).toMatch(/^\/\s+\/index\.html\s+200$/m)
    expect(read('public/_redirects')).toMatch(/^\/\*\s+\/app\.html\s+200$/m)
  })
})

describe('production auth URLs', () => {
  const auth = read('src/features/auth/AuthPages.tsx') + read('src/lib/authSync.ts')
  it('every email redirect is built from the page origin, never a hard-coded host', () => {
    expect(auth).not.toMatch(/localhost|127\.0\.0\.1/)
    const redirects = [...auth.matchAll(/(emailRedirectTo|redirectTo):\s*([^,}]+)/g)].map((m) => m[2])
    expect(redirects.length).toBeGreaterThanOrEqual(3)
    for (const r of redirects) expect(r).toMatch(/window\.location\.origin/)
  })
  it('confirmation and recovery land on the routes the router serves', () => {
    expect(auth).toMatch(/window\.location\.origin \+ '\/auth\/confirm'/)
    expect(auth).toMatch(/\/update-password/)
  })
  it('the assistant API has no localhost fallback in production builds', () => {
    const api = read('src/features/assistant/api.ts')
    expect(api).toMatch(/import\.meta\.env\.DEV \? 'http:\/\/localhost:8000' : ''/)
  })
})
