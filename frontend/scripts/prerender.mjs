// Post-build step: turns dist/index.html into the prerendered public landing page and keeps the plain SPA shell as
// dist/app.html for every other route (see vercel.json / public/_redirects). Run after `vite build` and `vite build --ssr`.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Optional arguments (used by e2e/serve.mjs): node scripts/prerender.mjs [distDir] [ssrDir]
const dist = resolve(root, process.argv[2] ?? 'dist')
const ssrDir = resolve(root, process.argv[3] ?? 'dist-prerender')

const shell = readFileSync(resolve(dist, 'index.html'), 'utf8')
if (!shell.includes('<div id="root"></div>')) throw new Error('dist/index.html has no empty #root to prerender into')

// 1. Every route except "/" gets the shell: the app renders there, never a flash of the landing page. The shell also
//    preloads the application chunk (and the shared chunks it imports) in parallel with the entry, so an app page needs no
//    second round trip. The list comes from Vite's manifest, which is not deployed.
const manifestPath = resolve(dist, '.vite', 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const entryFiles = new Set()
const collect = (key, into) => { const c = manifest[key]; if (!c || into.has(c.file)) return; into.add(c.file); for (const i of c.imports ?? []) collect(i, into) }
collect('index.html', entryFiles)
const appFiles = new Set()
collect('src/app/App.tsx', appFiles)
if (!appFiles.size) throw new Error('src/app/App.tsx is missing from the Vite manifest')
const appPreloads = [...appFiles].filter((f) => !entryFiles.has(f)).map((f) => `/${f}`)
const preloadTags = appPreloads.map((href) => `  <link rel="modulepreload" crossorigin href="${href}">\n`).join('')
writeFileSync(resolve(dist, 'app.html'), shell.replace('  </head>', `${preloadTags}  </head>`))

// 2. The public pages: the landing page at "/" and the legal pages (each its own .html, see vercel.json).
const { render, PAGES } = await import(pathToFileURL(resolve(ssrDir, 'prerender.js')).href)

// 3. A tiny blocking boot script, inlined (no extra request) and allowed by the page's CSP through its hash. Before first
//    paint it applies the visitor's landing theme (no light flash for dark-mode visitors). On the landing page only, for a
//    signed-in visitor or a Supabase email link, it hides the prerendered landing page so the app can render instead (no flash
//    of the wrong page) and starts fetching the application chunk right away. Legal pages show the same for everyone.
//    It mirrors src/lib/authStorage.ts (a session record counts only with stored tokens), src/data/store.ts and src/app/Root.tsx.
const theme = `var t=localStorage.getItem('mindflow.landing.theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';d.dataset.theme=t`
const landingBoot = `(function(){try{var d=document.documentElement,s=null;` +
  `if(Object.keys(localStorage).some(function(k){return/^sb-.*-auth-token$/.test(k)})){var r=localStorage.getItem('mindflow.session.v1');s=r&&JSON.parse(r)}` +
  `if((s&&!s.demo)||/(^|[#&?])(access_token|error_code|code)=/.test(location.hash+location.search)){d.classList.add('mf-app');` +
  `${JSON.stringify(appPreloads)}.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=u;document.head.appendChild(l)});return}` +
  `${theme}}catch(e){}})()`
const legalBoot = `(function(){try{var d=document.documentElement;${theme}}catch(e){}})()`

// The legal pages' own chunk, preloaded so they hydrate without a second round trip.
const legalFiles = new Set()
collect('src/features/legal/LegalPages.tsx', legalFiles)
const legalPreloads = [...legalFiles].filter((f) => !entryFiles.has(f)).map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`)
if (!legalPreloads.length) throw new Error('src/features/legal/LegalPages.tsx is missing from the Vite manifest')

const sizes = []
for (const page of PAGES) {
  let markup = render(page)
  if (!markup.includes('<h1')) throw new Error(`prerendered ${page} has no <h1>`)
  // React emits resource hints (e.g. <link rel="preload" as="image">) at the start of the markup. They belong in <head>;
  // left inside #root they would not match the client tree during hydration.
  const hints = []
  markup = markup.replace(/^(?:<link [^>]*\/?>)+/, (m) => { hints.push(...m.match(/<link [^>]*\/?>/g)); return '' })
  const boot = page === '/' ? landingBoot : legalBoot
  const hash = createHash('sha256').update(boot).digest('base64')
  let html = shell.replace('<div id="root"></div>', `<div id="root">${markup}</div>`)
  if (/script-src 'self'/.test(html)) html = html.replace("script-src 'self'", `script-src 'self' 'sha256-${hash}'`)
  const extra = page === '/' ? [] : legalPreloads
  // Legal pages get their own title in the static HTML (the components set the same one after hydration).
  if (page !== '/') html = html.replace(/<title>[^<]*<\/title>/, `<title>${markup.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] ?? 'Manolipi'} · Manolipi</title>`)
  html = html.replace('</title>', `</title>\n    <script>${boot}</script>${[...hints, ...extra].map((h) => `\n    ${h}`).join('')}`)
  const out = page === '/' ? 'index.html' : `${page.slice(1)}.html`
  writeFileSync(resolve(dist, out), html)
  sizes.push(`${out} ${(markup.length / 1024).toFixed(1)} kB`)
}
rmSync(resolve(dist, '.vite'), { recursive: true, force: true })
rmSync(ssrDir, { recursive: true, force: true })
console.log(`prerendered ${sizes.join(', ')}; app shell (preloading ${appPreloads.length} chunks) in dist/app.html`)
