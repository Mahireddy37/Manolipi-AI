# Landing page loading performance: report

Date: 2026-12-08 · Scope: `frontend/` (Vercel static hosting). Backend (Render) and Supabase were not changed.

## 1. Root cause

The landing page was **not** waiting on Render, Supabase or any API. A signed-out visit makes no backend or Supabase
requests, before or after this change. The delay came from how the frontend was bundled and booted:

1. **One big entry bundle.** `index.html` loaded a single 743 kB entry chunk (216 kB gzip) that held React, the router,
   the whole Supabase client (auth, storage, realtime, postgrest, about 900 kB of source), zod, and every workspace page
   (dashboard, notes, tasks, reminders, notifications, search, auth). The browser had to download, parse and run all of
   it before anything could render.
2. **The landing page itself was the lazy part.** `LandingPage` was a `lazy()` chunk, so its request started only
   *after* the 216 kB entry had run. That is a two-step waterfall on every first visit.
3. **A loading screen in between.** While that second chunk loaded, the global `<Suspense>` showed "Loading…".
4. **Auth and sync started on the landing page.** `Providers` wrapped every route, landing included, so the Supabase
   client was created and `startAuthSync`, `startWorkspaceSync` and the reminder delivery loop started for anonymous
   visitors who would never use them. None of these made network calls without a session, but each cost CPU time on the
   critical path.
5. **Empty HTML.** `index.html` had an empty `<div id="root">`, so nothing could paint until all of the above was done.

## 2. What changed

| Area | Change |
|---|---|
| Static landing page | The landing page is **prerendered at build time** (`src/app/prerender.tsx` + `scripts/prerender.mjs`) into `dist/index.html`. The first paint comes straight from the Vercel CDN as HTML and CSS, before any JavaScript runs. React then *hydrates* that markup (no blank frame, no spinner), inside `startTransition` so the work is split into short slices. |
| Public and app routes split | New `src/app/Root.tsx` decides synchronously, from the tab's own session record (no network, no auth client), whether this URL shows the landing page. The landing page ships in the entry chunk. Everything else (auth pages, Supabase, sync, `Providers`, the shell) moved into a lazily loaded **App chunk** (`src/app/App.tsx`), so auth starts only on auth or protected routes. |
| Code splitting | Dashboard, notes, note editor, search, tasks, calendar, reminders, notifications, AI assistant and settings are each their own chunk. A `<Suspense>` around the shell's `<Outlet>` keeps the sidebar on screen while a page loads. Once the workspace has loaded, the remaining pages are fetched in idle time so later navigation is instant. |
| No loading flashes | Suspense fallbacks use `DelayedFallback`: nothing for 400 ms, then a quiet "Loading…", so fast loads never flash a message. The landing page has no fallback at all. |
| Routing | `vercel.json` (both copies) and `public/_redirects`: `/` → `index.html` (the prerendered landing page), every other path → `app.html` (the plain app shell, so deep links never flash the landing page). `app.html` `modulepreload`s the App chunk so app pages load in one round trip. |
| Boot script | A tiny inline script (allowed by the CSP through its SHA-256 hash; no extra request) runs before first paint. It applies the visitor's landing theme, so dark-mode visitors don't see a light flash. For a signed-in tab, or a Supabase email link that lands on `/`, it hides the prerendered landing page and preloads the App chunk, so the dashboard appears without a landing-page flash. |
| Caching | `/assets/*` (content-hashed): `public, max-age=31536000, immutable`. HTML (`/`, `*.html`): `max-age=0, must-revalidate`, so a new deploy reaches users at once. Icons: 1 day plus `stale-while-revalidate`. `sw.js` stays `no-cache`. Security headers unchanged, and `Permissions-Policy` added to Vercel to match `_headers`. |
| Images | The logo (shown at 22–30 px) now uses the 64 px `favicon.png` (5.9 kB, the same artwork, sharp at 2×, and usually already cached as the tab icon) instead of the 256 px `logo.png` (34 kB). It is preloaded in `<head>` and decoded asynchronously. The landing page has no other images. |
| Fonts | Already system fonts (`ui-sans-serif`, Segoe UI, …): no web-font requests, nothing to optimise. |
| Hydration safety | `useLandingTheme` reads the theme in a layout effect; the theme-toggle icon is CSS-driven (`.lp-icon-sun` / `.lp-icon-moon`); `useInView` starts `false` on both server and client; the footer year allows a hydration difference. |
| Assistant consent fix | "Allow and continue" is now enabled only once the workspace has loaded from Supabase. Before, a click that landed before the load finished was overwritten by the saved settings (`settings: remote ?? local`). This race already existed; the faster page made it easy to hit, and the e2e suite caught it. |
| Note revision fix | `workspaceMerge.ts` keeps the higher note `revision` when a newer database row replaces the browser copy. The mirror never uploads `revision`, so rows read back as revision 1, and the legacy-demo cleanup then **deleted an edited demo note** (locally, and then from the database) on the second load. This bug already existed; the old e2e test passed only because its checks ran before that second pull finished. New unit test added. |
| Tests | `deployConfig.test.ts` pins the new routing and caching. `e2e/serve.mjs` now builds exactly like production (prerender included) and routes like Vercel, so the e2e suite exercises the real output. `auth.spec.ts` (expired session) now revokes the user *before* expiring the token: the old order raced with an ordinary background sync run that correctly refreshed the still-valid token. |

**Unchanged:** the UI design, colours, typography, animations and responsive layout (checked side by side, light and
dark, desktop and mobile); route protection (`RequireAuth`, RLS); the CSP; tab-scoped sessions; no new services or
dependencies.

## 3. Modified files

New:
- `frontend/src/app/Root.tsx`: splits public and app routes, `showsLanding()`, and preloads the App chunk for app URLs
- `frontend/src/app/loadApp.ts`: the single dynamic import of the App chunk
- `frontend/src/app/prerender.tsx`: build-time SSR entry for the landing page
- `frontend/scripts/prerender.mjs`: writes the prerendered `index.html`, the inline boot script with its CSP hash, and `app.html` with preloads
- `frontend/src/components/ui/DelayedFallback.tsx`

Changed:
- `frontend/src/app/main.tsx`: hydrate the prerendered landing page, or render the app once its chunk is ready
- `frontend/src/app/App.tsx`: now the lazy App chunk, with `Providers`, all app routes, per-page lazy chunks and idle warm-up
- `frontend/src/components/layout/Shell.tsx`: `<Suspense>` around `<Outlet>`
- `frontend/src/components/layout/Logo.tsx`: 64 px icon, async decode
- `frontend/src/features/landing/{LandingPage,LandingNav,LandingFooter,hooks,useLandingTheme}.tsx/ts`, `landing.css`: hydration-safe, and warms the App chunk when a visitor points at Sign in or Get started
- `frontend/src/features/assistant/AssistantPage.tsx`: consent button waits for the workspace load
- `frontend/src/styles/index.css`: `html.mf-app` rule used by the boot script
- `frontend/vite.config.ts`: `build.manifest` (read by the prerender step, then deleted from `dist/`)
- `frontend/package.json`: `build` = typecheck → vite build → SSR build → prerender
- `vercel.json`, `frontend/vercel.json`, `frontend/public/_redirects`, `frontend/public/_headers`: routing and caching
- `frontend/src/lib/workspaceMerge.ts` (+ `.test.ts`): keep the higher note revision on merge
- `frontend/src/lib/deployConfig.test.ts`, `frontend/e2e/serve.mjs`, `frontend/e2e/auth.spec.ts`: tests follow the new output
- `README.md`, `frontend/README.md`, `.gitignore`

## 4. Before and after

### Bundle

| | Before | After |
|---|---|---|
| JS needed to render the landing page | 743 kB entry + 46 kB landing chunk (**229 kB gzip**, 2 sequential requests) | **0 kB**: HTML paints first. 323 kB entry for interactivity (**101 kB gzip**, 1 request, React + router + landing only) |
| Requests on a cold landing visit | 7 | 4 (HTML, CSS, JS, icon) |
| Bytes transferred on a cold landing visit | 269 kB | 125 kB |
| Supabase client / auth / sync on the landing page | loaded and started | not downloaded, not started |
| Requests to Render or Supabase on the landing page | 0 | 0 |

### Lighthouse 12 (local production build; median of 3 runs before, 5 after; Lighthouse applies its own simulated network and CPU throttling)

| | Before | After |
|---|---|---|
| **Mobile** score | 93 | **100** |
| Mobile FCP | 2.16 s | **1.36 s** |
| Mobile LCP | 2.41 s | **1.43 s** |
| Mobile TBT | 177 ms | **25 ms** |
| Mobile Speed Index | 2.47 s | **1.36 s** |
| **Desktop** score | 100 | **100** |
| Desktop FCP / LCP | 0.53 s / 0.62 s | **0.37 s / 0.37 s** |
| CLS (both) | 0 | 0 |

### Real Chromium, cold cache, 412×823 (Playwright; median of 3)

| Network profile | Before LCP | After LCP |
|---|---|---|
| Unthrottled (local) | 536 ms (FCP was the "Loading…" text at 156 ms) | **344 ms**, real content, no loading text |
| Slow 4G (150 ms RTT, 1.6 Mbps, 4× CPU) | 3148 ms | **2244 ms** |
| Slow 3G (400 ms RTT, 400 kbps, 4× CPU) | 6928 ms | **3264 ms** |

On the throttled profiles the remaining time is mostly software rasterisation in headless Chromium (no GPU): a trace
shows only about 450 ms of main-thread work before first paint. A real phone rasterises on its GPU, and Lighthouse's
simulated numbers above reflect that more closely.

## 5. Verification

Local production build, served with the same routing and caching rules as `vercel.json`:

- [x] `index.html` contains the prerendered landing page; React hydrates it with **no console errors or hydration mismatches** (light and dark)
- [x] **Zero requests to Supabase or the backend** on the landing page; only the entry chunk loads
- [x] No "Loading…" text or spinner on the landing page
- [x] **Backend and Supabase blocked entirely** (connection refused): landing page fully works, Sign in still opens the login form
- [x] Slow 3G: the heading is visible before the entry JS has finished downloading
- [x] Dark-mode visitor gets the dark theme before any script runs (JS blocked)
- [x] Refresh keeps the chosen theme; the FAQ accordion and theme toggle work after hydration
- [x] Signed-out deep links (`/tasks/today`, `/notes/:id`) still redirect to `/login`; `/register` loads directly; app routes get the shell, never the landing markup
- [x] Signed-in tab refreshing `/`: the landing markup is hidden before JS runs (no wrong-page flash)
- [x] Supabase email link landing on `/` (`#error_code=…`) loads the App chunk so the auth client handles it
- [x] Visual comparison before and after: desktop light, desktop dark, mobile dark
- [x] Unit tests: 58/58 pass · Typecheck passes
- [x] E2E suite (Playwright, now against the prerendered production output with Vercel-style routing): 65 passed, 1 skipped (skipped before too)
- [ ] Production deployment: see section 6

## 6. Still open

- **Production:** the repository doesn't record the deployed URL, and the new code reaches Vercel only after it is
  committed and pushed. To finish this step: share the production URL, push the change, then rerun the same
  measurements and checks against it (cold cache, refresh, slow network, backend asleep).
