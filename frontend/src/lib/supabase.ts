import { createClient } from '@supabase/supabase-js'
import './tabSession' // must run before the client reads its stored session

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const real = (v?: string) => !!v && !v.includes('<') && !v.includes('>')

/** True when frontend/.env holds a real Supabase URL + anon key. Otherwise the app stays in demo mode. */
export const authConfigured = real(url) && real(anonKey)

/** Browser client. Uses only the public anon key; row access is enforced by RLS. Never put the service-role key here. */
export const supabase = authConfigured
  ? createClient(url!, anonKey!, { auth: { storage: typeof window !== 'undefined' ? window.sessionStorage : undefined, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null

/**
 * Auth errors Supabase puts in the URL (e.g. otp_expired). Captured at import time because supabase-js
 * clears the hash while it initialises, which would otherwise hide *why* a link failed.
 */
export const initialLinkError: string | null = (() => {
  if (typeof window === 'undefined') return null
  const q = new URLSearchParams(window.location.hash.replace(/^#/, '') + '&' + window.location.search.replace(/^\?/, ''))
  return q.get('error_code') || q.get('error') || null
})()

/** True when the page was opened from an implicit-flow confirmation link (#access_token=...). Captured before supabase-js clears the hash. */
export const initialLinkHadToken: boolean =
  typeof window !== 'undefined' && /(^|[#&])access_token=/.test(window.location.hash)

/** Human-readable message for a failed email link, or null when the URL carried no error. */
export function linkErrorMessage(code: string | null): string | null {
  if (!code) return null
  if (code === 'otp_expired' || code === 'access_denied')
    return 'This confirmation link is invalid or has expired. Request a new verification email below.'
  return 'This link could not be verified. Request a new verification email below.'
}
