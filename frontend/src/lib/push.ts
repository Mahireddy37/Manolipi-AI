// Background (tab-closed) reminder notifications via Web Push. The subscription is stored per signed-in user in
// `push_subscriptions` (RLS: own rows only) and removed on sign-out so a shared device never receives another account's reminders.
import { supabase } from './supabase'

const VAPID = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? ''
const real = !!VAPID && !VAPID.includes('<')

export type PushState = 'unsupported' | 'unconfigured' | 'denied' | 'off' | 'on'

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}
const b64url = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '')

async function registration() {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (!real || !supabase) return 'unconfigured'
  if (Notification.permission === 'denied') return 'denied'
  const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

/** Asks permission (must be called from a click), subscribes this browser and stores the subscription for the signed-in user. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (!real || !supabase) return 'unconfigured'
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'denied' : 'off'
  const reg = await registration()
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) }))
  const { data } = await supabase.auth.getUser()
  if (!data.user) throw new Error('Sign in first')
  const { error } = await supabase.from('push_subscriptions').upsert(
    { user_id: data.user.id, endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')), user_agent: navigator.userAgent.slice(0, 300), failure_count: 0 },
    { onConflict: 'endpoint' })
  if (error) throw new Error('Could not save the subscription')
  return 'on'
}

/** Removes this browser's subscription from the database and the push service. Safe to call when not subscribed. */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return
  try {
    const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()
    if (!sub) return
    if (supabase) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
    await sub.unsubscribe()
  } catch { /* best effort: the worker also deletes subscriptions the push service reports as gone */ }
}
