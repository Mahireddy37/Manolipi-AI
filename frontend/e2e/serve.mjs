// Builds the app against fake Supabase/API origins (so nothing real is contacted) and serves the production bundle.
// LIVE=1 builds with the real frontend/.env instead, for e2e/live.spec.ts.
import { execFileSync } from 'node:child_process'
import { build, preview } from 'vite'

const live = process.env.E2E_LIVE === '1'
if (!live) {
  process.env.VITE_SUPABASE_URL = 'https://e2e.supabase.test'
  process.env.VITE_SUPABASE_ANON_KEY = 'e2e-anon-key'
  process.env.VITE_API_BASE_URL = 'https://e2e-api.test'
  process.env.VITE_VAPID_PUBLIC_KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mn1jJTJPmuF9TLG1U8yi8y7xj2cbmGn3obmTUvSvM7eGd0YLZeUPw' // public test key (any valid P-256 point)
}
const outDir = live ? 'dist-e2e-live' : 'dist-e2e'
// The live build uses the VITE_* values passed in by e2e/live-staging.mjs (process variables beat frontend/.env).
await build({ logLevel: 'warn', build: { outDir, emptyOutDir: true } })
// Same output as `npm run build`: the landing page prerendered into index.html, the plain shell in app.html.
const ssrDir = `${outDir}-prerender`
await build({ logLevel: 'warn', build: { ssr: 'src/app/prerender.tsx', outDir: ssrDir, emptyOutDir: true } })
execFileSync(process.execPath, ['scripts/prerender.mjs', outDir, ssrDir], { stdio: 'inherit' })
// Route like vercel.json: "/" gets index.html (the landing page), the legal pages their own prerendered files, every other
// page URL gets the app shell.
const vercelRouting = {
  name: 'e2e-vercel-routing',
  configurePreviewServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = (req.url ?? '/').split(/[?#]/)[0]
      if (path === '/privacy-policy' || path === '/terms-and-conditions') req.url = `${path}.html`
      else if (path !== '/' && !path.includes('.') && (req.headers.accept ?? '').includes('text/html')) req.url = '/app.html'
      next()
    })
  },
}
const server = await preview({ plugins: [vercelRouting], build: { outDir }, preview: { port: 4173, host: 'localhost', strictPort: true } })
server.printUrls()
