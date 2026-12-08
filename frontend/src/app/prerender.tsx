// Build-time only (vite build --ssr): renders the public pages to static HTML (index.html and the legal pages), so a first
// visit paints real content straight from the CDN before any JavaScript runs. Never bundled into the browser app.
import { StrictMode, Suspense } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { LandingPage } from '../features/landing/LandingPage'
import { LegalPage } from '../features/legal/LegalPages'
import { LEGAL_PATHS } from './legal'

export const PAGES = ['/', ...LEGAL_PATHS]

export function render(location = '/'): string {
  // Same tree shape as Root.tsx renders for that URL, so hydration matches (legal pages sit inside a Suspense boundary).
  const page = location === '/' ? <LandingPage /> : <Suspense fallback={null}><LegalPage path={location} /></Suspense>
  return renderToString(
    <StrictMode>
      <StaticRouter location={location}>{page}</StaticRouter>
    </StrictMode>,
  )
}
