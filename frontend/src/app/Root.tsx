import { lazy, Suspense, type ComponentType } from 'react'
import { useLocation } from 'react-router-dom'
import { DelayedFallback } from '../components/ui/DelayedFallback'
import { useSession } from '../data/hooks'
import type { Session } from '../data/types'
import { LandingPage } from '../features/landing/LandingPage'
import { legalPath, loadLegal } from './legal'
import { loadApp } from './loadApp'
import { useJustSignedOut } from './useJustSignedOut'

const LazyApp = lazy(() => loadApp().then((m) => ({ default: m.App })))

// Opening an app URL directly (e.g. /login, /tasks/today) loads the app chunk before the first render (app.html preloads it in
// parallel with the entry), so the page renders in one pass instead of suspending first. Set once, before rendering starts.
let ReadyApp: ComponentType | null = null
// A signed-in visit also waits for the page it opens, so shell and content appear together.
export const prepareApp = (pathname: string, signedIn: boolean) => loadApp().then(async (m) => { if (signedIn) await m.preparePage(pathname); ReadyApp = m.App })

// The legal pages are a small chunk of their own. A prerendered legal page waits for it before hydrating (main.tsx), so
// it never shows a fallback; an in-app link to it suspends briefly (DelayedFallback shows nothing for the first 400 ms).
const LazyLegal = lazy(() => loadLegal().then((m) => ({ default: m.LegalPage })))
let ReadyLegal: ComponentType<{ path: string }> | null = null
export const prepareLegal = () => loadLegal().then((m) => { ReadyLegal = m.LegalPage })

/** Supabase email links that land on "/" carry tokens or errors; those need the auth client, so they go to the app. */
const AUTH_LINK = /(^|[#&?])(access_token|error_code|code)=/

/**
 * True when this URL shows the public landing page: "/" for a visitor who is not signed in. Decided synchronously from the
 * browser's stored session record (no network, no auth client), so the landing page renders on the first frame.
 */
export function showsLanding(pathname: string, hashAndSearch: string, session: Session | null): boolean {
  return pathname === '/' && (!session || session.demo) && !AUTH_LINK.test(hashAndSearch)
}

/** Public routes render straight from the entry bundle; everything else waits for the application chunk. */
export function Root() {
  const session = useSession()
  const { pathname, hash, search } = useLocation()
  const justSignedOut = useJustSignedOut(!!session && !session.demo)
  if (showsLanding(pathname, hash + search, session) && !justSignedOut) return <LandingPage />
  const legal = legalPath(pathname)
  if (legal) {
    const Legal = ReadyLegal ?? LazyLegal
    return <Suspense fallback={<DelayedFallback />}><Legal path={legal} /></Suspense>
  }
  const App = ReadyApp ?? LazyApp
  return <Suspense fallback={<DelayedFallback />}><App /></Suspense>
}
