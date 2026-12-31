import type { User } from '@supabase/supabase-js'
import { disablePush } from './push'
import { supabase } from './supabase'
import { getSession, getState, replaceState, setSession, subscribeSession, switchWorkspaceOwner } from '../data/store'
import { clearRecentSelection } from './assistantContext'
import { attachAuth, detachAuth, hasStoredAuth, storedAuthExpired } from './authStorage'
import { hasUnsyncedChanges } from './workspaceSync'

function toSession(user: User) {
  const email = user.email ?? ''
  const name = (user.user_metadata?.name as string | undefined) || email.split('@')[0] || 'User'
  return { email, name, demo: false, startedAt: user.last_sign_in_at ?? new Date().toISOString() }
}

// Set when the user chooses Sign out, until they sign in again (here or in another tab). While it is set, a leftover Supabase
// session (still being revoked in the background) can never sign the browser back in.
let leftOnPurpose = false

// The app opens at once with the stored sign-in and that account's own cached workspace; it never waits for Supabase. An access
// token that has run out is renewed in the background, which also proves the session is still good. One that has not run out is
// checked with the auth server once per visit. Either way a session that is over ends on Login, with its cached copy removed.
// Until then only this browser's copy is on screen: every database and backend request still needs a token the server accepts.
let checked = !supabase || storedAuthExpired()
async function checkSession(): Promise<void> {
  if (checked || !supabase) return
  checked = true
  const denied = (e: { status?: number } | null) => !!e && [400, 401, 403].includes(e.status ?? 0)
  try {
    const { data } = await supabase.auth.getSession()
    if (!data.session) return
    const { error } = await supabase.auth.getUser() // a revoked session is removed by the client itself
    if (!denied(error) || !hasStoredAuth()) return
    const renewed = await supabase.auth.refreshSession()
    if (!denied(renewed.error)) return // renewed, or no answer (offline): the client keeps retrying
    const now = await supabase.auth.getSession()
    if (now.data.session?.refresh_token === data.session.refresh_token) await supabase.auth.signOut({ scope: 'local' })
  } catch { /* no answer: nothing was proven either way */ }
}

/** Mirrors the Supabase auth session into the app's session store. Returns an unsubscribe function. */
export function startAuthSync(): () => void {
  if (!supabase) return () => {}
  const apply = (rawUser: User | null) => {
    // No session although one is still stored: it could not be renewed yet (offline), or another tab has just signed in.
    // Supabase deletes the stored session when it is really over, so this is not a sign-out; the client keeps retrying.
    if (!rawUser && hasStoredAuth()) return
    // Defence in depth: Supabase issues no session to unconfirmed users, but never trust one that lacks confirmation.
    const user = rawUser && rawUser.email_confirmed_at ? rawUser : null
    if (user && leftOnPurpose) return // the session being revoked after Sign out: never let it sign the tab back in
    if (user) {
      switchWorkspaceOwner(user.id) // load this account's own workspace copy before anything is shown or synced
      const s = toSession(user)
      const cur = getSession()
      if (!cur || cur.email !== s.email || cur.demo) replaceState({ ...getState(), profile: { ...getState().profile, email: s.email, name: s.name } }) // not an edit by the user
      setSession(s)
    } else if (getSession()) {
      const synced = !hasUnsyncedChanges()
      setSession(null) // signed out, expired, or a leftover demo session
      switchWorkspaceOwner(null, synced) // work that was never uploaded is kept for this account's next sign-in
      clearRecentSelection()
    }
  }
  // Another tab signed in or out (store.ts has already taken over its session and workspace).
  const follow = () => { if (!getSession()) clearRecentSelection(); else if (leftOnPurpose) void readyForSignIn() }
  const unfollow = subscribeSession(follow)
  follow()
  supabase.auth.getSession().then(({ data }) => apply(data.session?.user ?? null)).catch(() => undefined).then(checkSession)
  const { data } = supabase.auth.onAuthStateChange((_event, session) => apply(session?.user ?? null))
  return () => { unfollow(); data.subscription.unsubscribe() }
}

const withinMs = <T,>(p: Promise<T>, ms: number) => Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, ms))])
let revoking: Promise<void> = Promise.resolve()

/**
 * Signs this browser out, in every tab. Everything the user can see or reach changes at once, with no network wait: the
 * stored tokens, the session record, the cached workspace and the assistant context are cleared before this returns, and the
 * route guards show Login, even while the backend or Supabase is slow or down. (A cached workspace with edits that have not
 * reached the database is kept for that account's next sign-in, so no work is lost.) Then, in the background, this device's
 * push subscription is removed (RLS still needs the session for that) and the Supabase session is revoked.
 * The returned promise settles when that background work is done (or gave up).
 */
export function signOut(): Promise<void> {
  leftOnPurpose = true
  const synced = !hasUnsyncedChanges()
  detachAuth()
  setSession(null)
  switchWorkspaceOwner(null, synced)
  clearRecentSelection()
  try { localStorage.removeItem('mindflow.calendar.v1') } catch { /* last-viewed calendar date/view is cleared on explicit sign-out */ }
  revoking = (async () => {
    await withinMs(disablePush(), 5000) // this device must stop receiving this account's reminders
    if (supabase) await withinMs(supabase.auth.signOut({ scope: 'local' }), 5000) // this browser only; other devices stay signed in
  })()
  return revoking
}

/**
 * Call before a sign-in or sign-up request: waits until a Sign out in this tab has finished revoking its session (so it
 * cannot remove the new one), then lets the auth listener accept sessions again.
 */
export async function readyForSignIn(): Promise<void> {
  await revoking
  attachAuth()
  leftOnPurpose = false
}

export async function resendConfirmation(email: string): Promise<string | null> {
  if (!supabase) return 'Supabase is not configured.'
  const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: window.location.origin + '/auth/confirm' } })
  return error ? error.message : null
}

export const NOT_CONFIRMED_MSG = 'Please confirm your email before signing in.'
export const isNotConfirmed = (e: { code?: string; message: string }) => e.code === 'email_not_confirmed' || /not confirmed/i.test(e.message)
