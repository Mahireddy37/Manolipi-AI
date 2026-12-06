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

/** Mirrors the Supabase auth session into the app's session store. Returns an unsubscribe function. */
export function startAuthSync(): () => void {
  if (!supabase) return () => {}
  const apply = (rawUser: User | null) => {
    // Defence in depth: Supabase issues no session to unconfirmed users, but never trust one that lacks confirmation.
    const user = rawUser && rawUser.email_confirmed_at ? rawUser : null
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

export async function signOut() {
  await disablePush() // before the session ends (RLS needs it): this device must stop receiving this account's reminders
  if (supabase) await supabase.auth.signOut({ scope: 'local' }) // this tab/device only; other devices stay signed in
  setSession(null)
  switchWorkspaceOwner(null)
  clearRecentSelection()
  clearTabAuth()
  try { localStorage.removeItem('mindflow.calendar.v1') } catch { /* last-viewed calendar date/view is cleared on explicit sign-out */ }
}

export async function resendConfirmation(email: string): Promise<string | null> {
  if (!supabase) return 'Supabase is not configured.'
  const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: window.location.origin + '/auth/confirm' } })
  return error ? error.message : null
}

export const NOT_CONFIRMED_MSG = 'Please confirm your email before signing in.'
export const isNotConfirmed = (e: { code?: string; message: string }) => e.code === 'email_not_confirmed' || /not confirmed/i.test(e.message)
