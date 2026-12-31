// Where the sign-in is kept. The Supabase session and the app's own session record live in localStorage, so a sign-in lasts
// across refreshes, new tabs and browser restarts until the user signs out or Supabase rejects the session. Every tab shares
// them (store.ts and authSync.ts follow changes made by other tabs). Passwords are never stored.
// Only authentication records are touched here: workspace data (notes, tasks, ...) is never deleted by this module.

export const SESSION_RECORD_KEY = 'mindflow.session.v1'
export const ACTIVE_WORKSPACE_KEY = 'mindflow.workspace.active.v1'

const isAuthKey = (k: string) => /^sb-.*(auth-token|code-verifier)/.test(k)
const isTokenKey = (k: string) => /^sb-.*-auth-token$/.test(k)

// After Sign out this tab works on a private in-memory copy of its tokens: shared storage is already clean (closing the tab at
// once cannot leave a usable sign-in behind), while the tab can still remove its push subscription and revoke the session.
let detached: Map<string, string> | null = null

/** Takes the tokens out of shared storage, keeping them only in this tab's memory. */
export function detachAuth(): void {
  const mine = new Map<string, string>()
  try {
    for (const k of Object.keys(localStorage).filter(isAuthKey)) { mine.set(k, localStorage.getItem(k) ?? ''); localStorage.removeItem(k) }
  } catch { /* storage unavailable */ }
  detached = mine
}
/** Forgets the private copy and uses shared storage again (before a new sign-in). */
export function attachAuth(): void { detached = null }

/** Storage handed to the Supabase client. */
export const authStorage = {
  getItem: (k: string): string | null => { if (detached) return detached.get(k) ?? null; try { return localStorage.getItem(k) } catch { return null } },
  setItem: (k: string, v: string): void => { if (detached) detached.set(k, v); else try { localStorage.setItem(k, v) } catch { /* storage unavailable */ } },
  removeItem: (k: string): void => { if (detached) detached.delete(k); else try { localStorage.removeItem(k) } catch { /* storage unavailable */ } },
}

const storedToken = (): string | null => {
  try { const k = Object.keys(localStorage).find(isTokenKey); return k ? localStorage.getItem(k) : null } catch { return null }
}
/** True while shared storage holds a Supabase session. Supabase removes it when the session is revoked or rejected. */
export const hasStoredAuth = () => storedToken() !== null
/** Whose session is stored, so a cached workspace is only ever shown to the account it belongs to. */
function storedUserId(): string | null {
  try { return (JSON.parse(storedToken() ?? 'null') as { user?: { id?: string } } | null)?.user?.id ?? null } catch { return null }
}
/** True when the stored access token has run out: Supabase renews (or rejects) it in the background while the app is open. */
export function storedAuthExpired(): boolean {
  const raw = storedToken()
  if (!raw) return false
  try { return ((JSON.parse(raw) as { expires_at?: number }).expires_at ?? 0) * 1000 <= Date.now() } catch { return true }
}

// Versions before this one kept the sign-in in sessionStorage, with a heartbeat that told a refresh from a restored tab.
const OLD_HEARTBEAT_KEY = 'mindflow.tab.lastActive.v1'
const OLD_STALE_AFTER_MS = 2 * 60 * 1000

function init(): void {
  if (typeof window === 'undefined') return
  try {
    // A tab that was signed in when the app was updated stays signed in; its old records are then removed.
    const old = Object.keys(sessionStorage).filter((k) => isAuthKey(k) || k === SESSION_RECORD_KEY || k === ACTIVE_WORKSPACE_KEY)
    const fresh = Date.now() - Number(sessionStorage.getItem(OLD_HEARTBEAT_KEY) ?? 0) <= OLD_STALE_AFTER_MS
    if (fresh && !hasStoredAuth()) for (const k of old) localStorage.setItem(k, sessionStorage.getItem(k) ?? '')
    for (const k of [...old, OLD_HEARTBEAT_KEY]) sessionStorage.removeItem(k)

    if (!hasStoredAuth()) { // a session record without tokens means nothing
      localStorage.removeItem(SESSION_RECORD_KEY)
      localStorage.removeItem(ACTIVE_WORKSPACE_KEY)
    }
    // The cached workspace is shown before Supabase has answered, so it must belong to the account whose tokens are stored.
    const owner = storedUserId()
    const active = localStorage.getItem(ACTIVE_WORKSPACE_KEY)
    if (owner && active && active !== owner) localStorage.setItem(ACTIVE_WORKSPACE_KEY, owner)
  } catch { /* storage unavailable: nothing to do */ }
}
init()
