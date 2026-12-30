import { useSyncExternalStore } from 'react'
import type { User } from '@supabase/supabase-js'
import { disablePush } from './push'
import { supabase } from './supabase'
import { getSession, setSession, subscribeSession, switchWorkspaceOwner } from '../data/store'
import { clearRecentSelection } from './assistantContext'
import { attachAuth, detachAuth, hasStoredAuth, storedAuthExpired } from './authStorage'
import { hasUnsyncedChanges } from './workspaceSync'
import { updateProfile } from '../data/repository'

function toSession(user: User) {
  const email = user.email ?? ''
  const name = (user.user_metadata?.name as string | undefined) || email.split('@')[0] || 'User'
  return { email, name, demo: false, startedAt: user.last_sign_in_at ?? new Date().toISOString() }
}

// Set when the user chooses Sign out, until they sign in again (here or in another tab). While it is set, a leftover Supabase
// session (still being revoked in the background) can never sign the browser back in.
let leftOnPurpose = false

// A stored session whose access token has run out may have been revoked meanwhile, so protected pages wait until Supabase has
// renewed or rejected it. With no answer (offline) they open after a few seconds with the browser's own copy of the workspace.
const RENEW_WAIT_MS = 5000
let ready = !supabase || !storedAuthExpired()
const readyListeners = new Set<() => void>()
const settle = () => { if (!ready) { ready = true; readyListeners.forEach((l) => l()) } }
/** False while a stored but expired session is being renewed at start-up. */
export const useAuthReady = () => useSyncExternalStore((l) => { readyListeners.add(l); return () => { readyListeners.delete(l) } }, () => ready, () => ready)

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
      if (!cur || cur.email !== s.email || cur.demo) updateProfile({ email: s.email, name: s.name })
      setSession(s)
    } else if (getSession()) {
      setSession(null) // signed out, expired, or a leftover demo session
      switchWorkspaceOwner(null)
      clearRecentSelection()
    }
  }
  // Another tab signed in or out (store.ts has already taken over its session and workspace).
  const follow = () => { if (!getSession()) clearRecentSelection(); else if (leftOnPurpose) void readyForSignIn() }
  const unfollow = subscribeSession(follow)
  follow()
  const giveUp = window.setTimeout(settle, RENEW_WAIT_MS)
  supabase.auth.getSession().then(({ data }) => apply(data.session?.user ?? null)).catch(() => undefined).finally(settle)
  const { data } = supabase.auth.onAuthStateChange((_event, session) => apply(session?.user ?? null))
  return () => { unfollow(); window.clearTimeout(giveUp); data.subscription.unsubscribe() }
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
