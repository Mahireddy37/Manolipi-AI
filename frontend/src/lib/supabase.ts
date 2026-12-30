import { createClient } from '@supabase/supabase-js'
import { authStorage } from './authStorage' // must run before the client reads its stored session

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const real = (v?: string) => !!v && !v.includes('<') && !v.includes('>')

/** Random id of this app instance (tab). Sent with every database write so realtime echoes of our own writes can be ignored. */
export const CLIENT_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)

/** Reconnect delay for the realtime WebSocket: exponential back-off (1 s, 2 s, 4 s … capped at 30 s) with ±30 % jitter. */
export const reconnectDelay = (tries: number, rnd: () => number = Math.random) => Math.round(Math.min(30_000, 1000 * 2 ** Math.max(0, tries - 1)) * (0.7 + rnd() * 0.6))

type Heartbeat = string // 'sent' | 'ok' | 'error' | 'timeout' | 'disconnected' (realtime-js HeartbeatStatus)
const heartbeatListeners = new Set<(s: Heartbeat) => void>()
/** Realtime heartbeat results (every 25 s while connected), for the connection status. */
export const onRealtimeHeartbeat = (l: (s: Heartbeat) => void) => { heartbeatListeners.add(l); return () => { heartbeatListeners.delete(l) } }

/** True when frontend/.env holds a real Supabase URL + anon key. Otherwise the app stays in demo mode. */
export const authConfigured = real(url) && real(anonKey)

/** Browser client. Uses only the public anon key; row access is enforced by RLS. Never put the service-role key here. */
export const supabase = authConfigured
  ? createClient(url!, anonKey!, {
      auth: { storage: typeof window !== 'undefined' ? authStorage : undefined, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { headers: { 'x-client-id': CLIENT_ID } },
      // One WebSocket per tab, opened only when lib/realtime.ts subscribes (after sign-in). The client renews its token on refresh.
      realtime: { reconnectAfterMs: (tries: number) => reconnectDelay(tries), heartbeatIntervalMs: 25_000, heartbeatCallback: (s: Heartbeat) => heartbeatListeners.forEach((l) => l(s)) },
    })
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
