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

// 2. The public pages: the landing page at "/" and the legal pages (each its own .html, see vercel.json).
const { render, renderShell, PAGES } = await import(pathToFileURL(resolve(ssrDir, 'prerender.js')).href)

// 3. A tiny blocking boot script, inlined (no extra request) and allowed by the page's CSP through its hash. Before first
//    paint it applies the visitor's landing theme (no light flash for dark-mode visitors). On the landing page only, for a
//    signed-in visitor or a Supabase email link, it hides the prerendered landing page so the app can render instead (no flash
//    of the wrong page). Legal pages show the same for everyone.
//    For a signed-in visitor, on "/" and in app.html, it also applies their own theme and starts fetching the application chunk,
//    the chunk of the page being opened and a connection to Supabase, all in parallel with the entry.
//    It mirrors src/lib/authStorage.ts (a session record counts only with stored tokens), src/data/store.ts and src/app/Root.tsx.
const theme = `var t=localStorage.getItem('mindflow.landing.theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';d.dataset.theme=t`
// Chunks of each workspace page that neither the entry nor the app chunk brings along (first match wins, as in src/app/pages.tsx).
const PAGE_CHUNKS = [
  ['^/$', 'dashboard/DashboardPage'], ['^/notes/.', 'notes/NoteEditorPage'], ['^/notes', 'notes/NotesPage'], ['^/search', 'search/SearchPage'], ['^/tasks', 'tasks/TasksPage'],
  ['^/calendar', 'calendar/CalendarPage'], ['^/reminders', 'reminders/RemindersPage'], ['^/notifications', 'notifications/NotificationsPage'], ['^/assistant', 'assistant/AssistantPage'], ['^/settings', 'settings/SettingsPage'],
].map(([path, file]) => {
  const files = new Set()
  // A page whose module other chunks import too is listed in the manifest under its chunk name instead of its source path.
  const source = `src/features/${file}.tsx`
  collect(manifest[source] ? source : Object.keys(manifest).find((k) => k.startsWith(`_${file.split('/')[1]}-`)), files)
  if (!files.size) throw new Error(`src/features/${file}.tsx is missing from the Vite manifest`)
  return [path, [...files].filter((f) => !entryFiles.has(f) && !appFiles.has(f)).map((f) => `/${f}`)]
})
const supabaseOrigin = shell.match(/connect-src 'self' (https?:\/\/[^\s;"]+)/)?.[1] ?? ''
const link = `function L(r,u){var l=document.createElement('link');l.rel=r;l.crossOrigin='';l.href=u;document.head.appendChild(l)}`
const session = `Object.keys(localStorage).some(function(k){return/^sb-.*-auth-token$/.test(k)})&&JSON.parse(localStorage.getItem('mindflow.session.v1')||'null')`
const signedInBoot = `var P=${JSON.stringify(PAGE_CHUNKS)},p=location.pathname,b=JSON.parse(localStorage.getItem('mindflow.boot.prefs.v1')||'{}');` +
  `d.dataset.theme=b.theme==='dark'||(b.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';` +
  `d.dataset.contrast=b.highContrast?'high':'normal';d.dataset.motion=b.reduceMotion?'reduce':'normal';d.style.setProperty('--font-scale',b.largeText?'1.125':'1');` +
  `${supabaseOrigin ? `L('preconnect',${JSON.stringify(supabaseOrigin)});` : ''}` +
  `for(var i=0;i<P.length;i++)if(new RegExp(P[i][0]).test(p)){d.classList.add('mf-boot');P[i][1].forEach(function(u){L('modulepreload',u)});break}`
const landingBoot = `(function(){try{var d=document.documentElement,s=${session};${link}` +
  `if((s&&!s.demo)||/(^|[#&?])(access_token|error_code|code)=/.test(location.hash+location.search)){d.classList.add('mf-app');` +
  `${JSON.stringify(appPreloads)}.forEach(function(u){L('modulepreload',u)});if(s&&!s.demo){${signedInBoot}}return}` +
  `${theme}}catch(e){}})()`
const appBoot = `(function(){try{var d=document.documentElement,s=${session};${link}if(s&&!s.demo){${signedInBoot}}}catch(e){}})()`
// 4. The static app shell, for a signed-in visitor's first frame. It waits inside <template> elements (inert: not rendered, not
//    exposed, no requests) and a second inline script shows the variant that matches the sidebar setting (Shell.tsx has the same
//    rule), marking the current link. React removes it in the same frame that it renders the real shell (src/app/App.tsx).
const shellBoot = `(function(){try{if(!document.documentElement.classList.contains('mf-boot'))return;var c=localStorage.getItem('mindflow.sidebar.collapsed'),p=location.pathname,` +
  `n=document.getElementById(c==='1'||(c!=='0'&&innerWidth<1024)?'mf-shell-slim':'mf-shell-wide').content.cloneNode(true),b=document.createElement('div');b.id='mf-shell';b.inert=true;b.setAttribute('aria-hidden','true');b.appendChild(n);` +
  `b.querySelectorAll('nav a,a[href="/settings"]').forEach(function(a){var h=a.getAttribute('href');if(h==='/'?p==='/':p===h||p.indexOf(h+'/')===0){a.classList.remove('hover:bg-hover');a.classList.add('bg-selected','font-medium')}});` +
  `document.body.insertBefore(b,document.body.firstChild)}catch(e){}})()`
const shellMarkup = `<template id="mf-shell-wide">${renderShell(false)}</template><template id="mf-shell-slim">${renderShell(true)}</template><script>${shellBoot}</script>\n    `
if (!shellMarkup.includes('aria-label="Main"')) throw new Error('the prerendered app shell has no navigation')
const allow = (html, ...scripts) => html.replace("script-src 'self'", `script-src 'self' ${scripts.map((x) => `'sha256-${createHash('sha256').update(x).digest('base64')}'`).join(' ')}`)
writeFileSync(resolve(dist, 'app.html'), allow(shell, appBoot, shellBoot)
  .replace('</title>', () => `</title>\n    <script>${appBoot}</script>`)
  .replace('  </head>', () => `${preloadTags}  </head>`)
  .replace('<div id="root"></div>', () => `${shellMarkup}<div id="root"></div>`))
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
  let html = shell.replace('<div id="root"></div>', () => `${page === '/' ? shellMarkup : ''}<div id="root">${markup}</div>`)
  html = page === '/' ? allow(html, boot, shellBoot) : allow(html, boot)
  const extra = page === '/' ? [] : legalPreloads
  // Legal pages get their own title in the static HTML (the components set the same one after hydration).
  if (page !== '/') html = html.replace(/<title>[^<]*<\/title>/, `<title>${markup.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] ?? 'Manolipi'} · Manolipi</title>`)
  html = html.replace('</title>', () => `</title>\n    <script>${boot}</script>${[...hints, ...extra].map((h) => `\n    ${h}`).join('')}`)
  const out = page === '/' ? 'index.html' : `${page.slice(1)}.html`
  writeFileSync(resolve(dist, out), html)
  sizes.push(`${out} ${(markup.length / 1024).toFixed(1)} kB`)
}
rmSync(resolve(dist, '.vite'), { recursive: true, force: true })
rmSync(ssrDir, { recursive: true, force: true })
console.log(`prerendered ${sizes.join(', ')}; app shell (preloading ${appPreloads.length} chunks) in dist/app.html`)
