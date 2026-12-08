import type { User } from '@supabase/supabase-js'
import { disablePush } from './push'
import { supabase } from './supabase'
import { getSession, setSession, switchWorkspaceOwner } from '../data/store'
import { clearRecentSelection } from './assistantContext'
import { clearTabAuth } from './tabSession'
import { updateProfile } from '../data/repository'

function toSession(user: User) {
  const email = user.email ?? ''
  const name = (user.user_metadata?.name as string | undefined) || email.split('@')[0] || 'User'
  return { email, name, demo: false, startedAt: user.last_sign_in_at ?? new Date().toISOString() }
}

// Set when the user chooses Sign out, until they submit a sign-in or sign-up form again. While it is set, a leftover Supabase
// session (still being revoked in the background) can never sign the tab back in, and protected pages (e.g. reached with
// the Back button) send the visitor to the public landing page rather than to Login.
let leftOnPurpose = false
/** True after the user signed out in this tab and has not started signing in again. */
export const signedOutByUser = () => leftOnPurpose

/** Mirrors the Supabase auth session into the app's session store. Returns an unsubscribe function. */
export function startAuthSync(): () => void {
  if (!supabase) return () => {}
  const apply = (rawUser: User | null) => {
    // Defence in depth: Supabase issues no session to unconfirmed users, but never trust one that lacks confirmation.
    const user = rawUser && rawUser.email_confirmed_at ? rawUser : null
    if (user && leftOnPurpose) return // the session being revoked after Sign out: never let it sign the tab back in
    if (user) {
      switchWorkspaceOwner(user.id) // load this account's own workspace copy before anything is shown or synced
      const s = toSession(user)
      const cur = getSession()
      if (!cur || cur.email !== s.email || cur.demo) updateProfile({ email: s.email, name: s.name })
      setSession(s)
    } else if (getSession()) {
      setSession(null) // signed out, expired, or a leftover demo session
      switchWorkspaceOwner(null)
      clearRecentSelection()
    }
  }
  supabase.auth.getSession().then(({ data }) => apply(data.session?.user ?? null))
  const { data } = supabase.auth.onAuthStateChange((_event, session) => apply(session?.user ?? null))
  return () => data.subscription.unsubscribe()
}

const withinMs = <T,>(p: Promise<T>, ms: number) => Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, ms))])
let revoking: Promise<void> = Promise.resolve()

/**
 * Signs this tab out. Everything the user can see or reach changes at once, with no network wait: the session record,
 * the workspace copy in memory and the assistant context are cleared before this returns, so the caller can go straight
 * to the landing page, even while the backend or Supabase is slow or down. Then, in the background, this device's push
 * subscription is removed (RLS still needs the session for that) and the Supabase refresh token is revoked, after which the
 * tab's sign-in records are wiped. The returned promise settles when that background work is done (or gave up).
 */
export function signOut(): Promise<void> {
  leftOnPurpose = true
  setSession(null)
  switchWorkspaceOwner(null)
  clearRecentSelection()
  try { localStorage.removeItem('mindflow.calendar.v1') } catch { /* last-viewed calendar date/view is cleared on explicit sign-out */ }
  revoking = (async () => {
    await withinMs(disablePush(), 5000) // this device must stop receiving this account's reminders
    if (supabase) await withinMs(supabase.auth.signOut({ scope: 'local' }), 5000) // this tab/device only; other devices stay signed in
    if (!getSession()) clearTabAuth() // Supabase normally removed its tokens already; this also covers an unreachable server
  })()
  return revoking
}

/**
 * Call before a sign-in or sign-up request: waits until a Sign out in this tab has finished revoking its session (so it
 * cannot remove the new one), then lets the auth listener accept sessions again.
 */
export async function readyForSignIn(): Promise<void> {
  await revoking
  leftOnPurpose = false
}

export async function resendConfirmation(email: string): Promise<string | null> {
  if (!supabase) return 'Supabase is not configured.'
  const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: window.location.origin + '/auth/confirm' } })
  return error ? error.message : null
}

export const NOT_CONFIRMED_MSG = 'Please confirm your email before signing in.'
export const isNotConfirmed = (e: { code?: string; message: string }) => e.code === 'email_not_confirmed' || /not confirmed/i.test(e.message)
