import { startTransition, StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '../styles/index.css'
import { getSessionSnapshot } from '../data/store'
import { prepareApp, Root, showsLanding } from './Root'

const container = document.getElementById('root')!
const tree = (
  <StrictMode>
    <BrowserRouter>
      <Root />
    </BrowserRouter>
  </StrictMode>
)

// index.html ships the landing page prerendered at build time. When this visit really shows it, React adopts that markup
// (no blank frame, no spinner); otherwise the markup is dropped and the app renders from scratch. Hydrating inside a
// transition lets React split the work into short slices, so the page stays responsive while it becomes interactive.
const { pathname, hash, search } = window.location
if (container.hasChildNodes() && showsLanding(pathname, hash + search, getSessionSnapshot())) {
  startTransition(() => { hydrateRoot(container, tree) })
} else {
  // An app page: render once the app chunk is in (if it fails to load, the lazy fallback retries and reports it).
  void prepareApp().catch(() => undefined).then(() => {
    container.replaceChildren()
    document.documentElement.classList.remove('mf-app') // set by the boot script to hide the prerendered landing page
    createRoot(container).render(tree)
  })
}
