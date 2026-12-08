// Build-time only (vite build --ssr): renders the public landing page to static HTML for index.html, so the first visit
// paints real content straight from the CDN before any JavaScript runs. Never bundled into the browser app.
import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { LandingPage } from '../features/landing/LandingPage'

export function render(): string {
  return renderToString(
    <StrictMode>
      <StaticRouter location="/">
        <LandingPage />
      </StaticRouter>
    </StrictMode>,
  )
}
