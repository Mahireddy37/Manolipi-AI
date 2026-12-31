// Build-time only (vite build --ssr): renders the public pages to static HTML (index.html and the legal pages), so a first
// visit paints real content straight from the CDN before any JavaScript runs. Never bundled into the browser app.
import { StrictMode, Suspense } from 'react'
import { renderToString } from 'react-dom/server'
import { Route, Routes, StaticRouter } from 'react-router-dom'
import { Shell } from '../components/layout/Shell'
import { PageSkeleton } from '../components/ui/Skeleton'
import { LandingPage } from '../features/landing/LandingPage'
import { LegalPage } from '../features/legal/LegalPages'
import { LEGAL_PATHS } from './legal'

export const PAGES = ['/', ...LEGAL_PATHS]

/**
 * The app shell (sidebar, navigation, mobile header) with nobody's data in it. The boot script shows it on the first frame of a
 * signed-in visit, before any JavaScript bundle has run. No link is marked as current: the boot script does that from the URL.
 */
export function renderShell(collapsed: boolean): string {
  const html = renderToString(
    <StaticRouter location="/boot">
      <Routes><Route element={<Shell startCollapsed={collapsed} />}><Route path="*" element={<PageSkeleton />} /></Route></Routes>
    </StaticRouter>,
  )
  return html.replace(/^(?:<link [^>]*\/?>)+/, '').replace(/ id="[^"]*"/g, '') // ids stay unique once the real shell renders
}

export function render(location = '/'): string {
  // Same tree shape as Root.tsx renders for that URL, so hydration matches (legal pages sit inside a Suspense boundary).
  const page = location === '/' ? <LandingPage /> : <Suspense fallback={null}><LegalPage path={location} /></Suspense>
  return renderToString(
    <StrictMode>
      <StaticRouter location={location}>{page}</StaticRouter>
    </StrictMode>,
  )
}
