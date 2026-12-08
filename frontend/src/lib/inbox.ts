// Server notifications (signed-in accounts): the inbox lives in public.notifications. The UI updates the browser copy at once
// (repository.ts) and this module saves the change; realtime then brings it to the user's other devices. Demo/offline mode
// keeps notifications in the browser only.
import { getSession } from '../data/store'
import { supabase } from './supabase'

/** True for a signed-in (non-demo) account with Supabase configured: notifications come from the server. */
export const serverNotifications = () => !!supabase && !!getSession() && !getSession()!.demo

type Patch = { seen_at?: string; state?: 'delivered' | 'snoozed' | 'dismissed'; dismissed_at?: string | null; snooze_until?: string | null }

const retry = async (fn: () => PromiseLike<{ error: unknown }>) => {
  for (let i = 0; i < 3; i++) {
    const { error } = await fn()
    if (!error) return
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i))
  }
}

export function saveInbox(ids: string[], patch: Patch): void {
  if (!supabase || !ids.length) return
  void retry(() => supabase!.from('notifications').update(patch).in('id', ids))
}

export function removeFromInbox(ids: string[]): void {
  if (!supabase || !ids.length) return
  void retry(() => supabase!.from('notifications').delete().in('id', ids))
}

/** Snooze on the server: the notification is marked snoozed and a one-off occurrence is scheduled (the worker delivers it). */
export function snoozeOnServer(id: string, minutes: number): void {
  if (!supabase) return
  void retry(() => supabase!.rpc('snooze_notification', { p_notification: id, p_minutes: minutes }))
}
