// Tab-scoped sign-in. The Supabase session and the app's own session record live in sessionStorage, so closing the
// tab/browser ends the sign-in, a new tab starts at the login page, and a refresh keeps the user signed in.
// Closing is never detected through close events (they are unreliable). Instead every tab writes a heartbeat; a tab that
// the browser *restores* after being closed comes back with its old sessionStorage but a stale heartbeat, so it is signed out.
// Only authentication records are touched here: workspace data (notes, tasks, ...) is never deleted by this module.

export const SESSION_RECORD_KEY = 'mindflow.session.v1'
export const ACTIVE_WORKSPACE_KEY = 'mindflow.workspace.active.v1'
const HEARTBEAT_KEY = 'mindflow.tab.lastActive.v1'
const STALE_AFTER_MS = 2 * 60 * 1000
const BEAT_EVERY_MS = 20 * 1000

const isAuthKey = (k: string) => /^sb-.*(auth-token|code-verifier)/.test(k)

/** Removes every sign-in record of this tab (Supabase tokens + the app session). Workspace data is kept. */
export function clearTabAuth(): void {
  try {
    for (const k of Object.keys(sessionStorage)) if (isAuthKey(k)) sessionStorage.removeItem(k)
    sessionStorage.removeItem(SESSION_RECORD_KEY)
    sessionStorage.removeItem(ACTIVE_WORKSPACE_KEY)
  } catch { /* storage unavailable */ }
}

function init(): void {
  if (typeof window === 'undefined') return
  try {
    // Earlier versions kept the sign-in in localStorage, which survives closing the browser: remove those leftovers.
    for (const k of Object.keys(localStorage)) if (isAuthKey(k)) localStorage.removeItem(k)
    localStorage.removeItem(SESSION_RECORD_KEY)
    localStorage.removeItem(ACTIVE_WORKSPACE_KEY)

    const last = Number(sessionStorage.getItem(HEARTBEAT_KEY) ?? 0)
    if (last && Date.now() - last > STALE_AFTER_MS) clearTabAuth() // a restored tab, not a refresh
    const beat = () => { try { sessionStorage.setItem(HEARTBEAT_KEY, String(Date.now())) } catch { /* ignore */ } }
    beat()
    window.setInterval(beat, BEAT_EVERY_MS)
    window.addEventListener('pagehide', beat) // fires on refresh and on close: a refresh is fresh, a later restore is stale
    window.addEventListener('beforeunload', beat)
    document.addEventListener('visibilitychange', beat)
  } catch { /* storage unavailable: nothing to do */ }
}
init()
