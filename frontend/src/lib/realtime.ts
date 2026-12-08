// Real-time sync: one Supabase Realtime connection (a single WSS socket) per app instance, opened only after sign-in, once the
// account's workspace has loaded. Never used on the landing, login or legal pages (this module lives in the app chunk and
// connects only for a signed-in session).
//
// Two private channels share the socket: `workspace:<id>` (notes, tasks, events, reminders, folders, tags, notifications) and
// `user:<id>` (settings, profile). The database sends a small event after each committed change (migration 005); RLS on
// realtime.messages lets only members listen. Events carry ids, never content: this module reads the named records through
// the normal REST API (RLS again) and merges them into the store (workspaceSync.applyRemoteChanges). So duplicate or out-of-
// order events are harmless: every event is answered with the record as it is now.
//
// Reliability: realtime-js sends a heartbeat every 25 s and reconnects with back-off + jitter (supabase.ts). If a channel
// still fails, it is rebuilt here with the same back-off. After any reconnect, and when a tab returns after a long time in the
// background, the whole workspace is re-read once (resync) to recover events missed meanwhile. Nothing else depends on this
// connection: saving, loading and notifications keep working over REST and the server scheduler when it is down.
import { useSyncExternalStore } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { getSession, getState, subscribeSession } from '../data/store'
import type { AppNotification } from '../data/types'
import { CLIENT_ID, onRealtimeHeartbeat, reconnectDelay, supabase } from './supabase'
import type { Kind, RemoteChanges } from './workspaceMerge'
import { fetchRecords, fetchSettings, type TableKey } from './workspacePull'
import { applyRemoteChanges, getHydration, resync, subscribeHydration, syncContext } from './workspaceSync'

export type RealtimeState = 'off' | 'connecting' | 'live' | 'reconnecting'
let state: RealtimeState = 'off'
const listeners = new Set<() => void>()
const setState = (s: RealtimeState) => { if (s !== state) { state = s; listeners.forEach((l) => l()) } }
export const getRealtimeState = () => state
export const useRealtimeState = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state, () => state)

const newNotificationListeners = new Set<(n: AppNotification[]) => void>()
/** Called with notifications that arrived from the server while the app was open (for an in-app alert). */
export const onNewNotifications = (l: (n: AppNotification[]) => void) => { newNotificationListeners.add(l); return () => { newNotificationListeners.delete(l) } }

/** Event as sent by public.broadcast_change() (migration 005). */
export interface ChangeEvent { t: string; op: string; ids: string[]; eid: string; o: string | null; at: string }
const KINDS = new Set<string>(['folders', 'notes', 'tasks', 'events', 'reminders', 'notifications', 'settings', 'profile'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function parseEvent(p: unknown): ChangeEvent | null {
  const e = p as Partial<ChangeEvent> | null
  if (!e || typeof e !== 'object' || typeof e.t !== 'string' || !KINDS.has(e.t) || !Array.isArray(e.ids) || typeof e.eid !== 'string') return null
  const ids = e.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)).map((x) => x.toLowerCase())
  return { t: e.t, op: String(e.op ?? ''), ids, eid: e.eid, o: typeof e.o === 'string' ? e.o : null, at: String(e.at ?? '') }
}

/** Collects events for a short moment so a burst (e.g. 50 rows saved at once) becomes one read per table. */
export class EventBatcher {
  private seen: string[] = []
  private seenSet = new Set<string>()
  private want = new Map<string, Set<string>>()
  constructor(private ownClient: string) {}
  /** False when the event is ignored (our own write, a duplicate, or not for this app). */
  add(raw: unknown): boolean {
    const e = parseEvent(raw)
    if (!e || e.o === this.ownClient || this.seenSet.has(e.eid)) return false
    this.seenSet.add(e.eid)
    this.seen.push(e.eid)
    if (this.seen.length > 500) this.seenSet.delete(this.seen.shift()!)
    const set = this.want.get(e.t) ?? new Set<string>()
    for (const id of e.ids) set.add(id)
    this.want.set(e.t, set)
    return true
  }
  take(): Map<string, string[]> {
    const out = new Map([...this.want].map(([k, v]) => [k, [...v]]))
    this.want.clear()
    return out
  }
  get size() { return this.want.size }
}

let channels: RealtimeChannel[] = []
let active: { workspaceId: string; userId: string } | null = null
let subscribed = new Set<string>()
let everLive = false
let rebuildTries = 0
let rebuildTimer: number | undefined
let flushTimer: number | undefined
let resyncTimer: number | undefined
let batcher = new EventBatcher(CLIENT_ID)
let hiddenAt = 0

async function flush() {
  flushTimer = undefined
  const ctx = active
  if (!ctx) return
  const batch = batcher.take()
  if (!batch.size) return
  const want: Partial<Record<TableKey, string[]>> = {}
  for (const k of ['folders', 'notes', 'tasks', 'events', 'reminders', 'notifications'] as TableKey[]) if (batch.get(k)?.length) want[k] = batch.get(k)!
  try {
    const got = await fetchRecords(ctx.workspaceId, want)
    const ch: RemoteChanges = { ...got as RemoteChanges, deleted: {} }
    for (const [k, ids] of Object.entries(want) as [Kind, string[]][]) {
      const found = new Set(((got[k] ?? []) as { id: string }[]).map((r) => r.id))
      ch.deleted![k] = ids.filter((id) => !found.has(id)) // gone from the database (or no longer visible to this user)
    }
    if (batch.has('settings')) ch.settings = await fetchSettings(ctx.userId)
    if (batch.has('profile')) {
      const { data } = await supabase!.from('profiles').select('display_name,timezone').eq('id', ctx.userId).maybeSingle()
      if (data) ch.profile = { name: data.display_name ?? undefined, timezone: data.timezone ?? undefined }
    }
    if (active !== ctx) return
    const before = new Set(getState().notifications.map((n) => n.id))
    await applyRemoteChanges(ch, ctx.userId)
    announce(before)
  } catch {
    scheduleResync(3000) // reading failed (network): catch up with one full read shortly
  }
}

function scheduleResync(ms: number) {
  window.clearTimeout(resyncTimer)
  resyncTimer = window.setTimeout(() => {
    const ctx = active
    if (!ctx) return
    refresh(ctx.userId).catch(() => scheduleResync(Math.min(60_000, ms * 2)))
  }, ms)
}

/**
 * While live sync is down the app keeps itself current by reading the workspace every 20 seconds (only while the tab is visible).
 * So a missing server setup or a blocked WebSocket never leaves the screen stale; it only loses the "instant" part.
 */
let pollTimer: number | undefined
const startPolling = () => {
  if (pollTimer !== undefined || !active) return
  pollTimer = window.setInterval(() => {
    const ctx = active
    if (!ctx) return stopPolling()
    if (document.visibilityState !== 'visible' || navigator.onLine === false) return
    // While live this is only a slow safety net (a broadcast can be dropped by the service without the socket noticing).
    if (state !== 'live' || ++liveTicks % 6 === 0) void refresh(ctx.userId).catch(() => {})
  }, 20_000)
}
let liveTicks = 0
const stopPolling = () => { window.clearInterval(pollTimer); pollTimer = undefined }

let lastIssue = ''

/** Notifications already announced with an in-app popup, so the same one never pops up twice (events and refreshes can both see it). */
const announced = new Set<string>()
function announce(before: Set<string>) {
  const fresh = getState().notifications.filter((n) => n.delivery === 'server' && !n.seenAt && n.state === 'delivered' && !before.has(n.id) && !announced.has(n.id))
  if (!fresh.length) return
  for (const n of fresh) announced.add(n.id)
  newNotificationListeners.forEach((l) => l(fresh))
}
/** A full refresh that also announces notifications that arrived since the last one (used by the fallback polling and reconnects). */
async function refresh(userId: string): Promise<boolean> {
  const before = new Set(getState().notifications.map((n) => n.id))
  const ok = await resync(userId)
  announce(before)
  return ok
}
/** Reported once per distinct reason, so a failing join leaves a clear trace in the console instead of a silent loop. */
const reportIssue = (topic: string, status: string, err?: Error) => {
  const msg = `${topic.split(':')[0]} channel ${status}${err?.message ? `: ${err.message}` : ''}`
  if (msg === lastIssue) return
  lastIssue = msg
  console.warn(`[realtime] ${msg}`)
}

function onStatus(topic: string, status: string, ctx: { workspaceId: string; userId: string }, err?: Error) {
  if (active !== ctx) return
  if (status === 'SUBSCRIBED') {
    subscribed.add(topic)
    if (subscribed.size === channels.length) {
      window.clearTimeout(rebuildTimer)
      rebuildTries = 0
      lastIssue = ''
      liveTicks = 0
      startPolling() // keeps running while live as the slow safety net (every 2 minutes)
      if (everLive) scheduleResync(500) // back after an interruption: recover anything missed
      everLive = true
      setState('live')
    }
    return
  }
  // CHANNEL_ERROR / TIMED_OUT / CLOSED. realtime-js retries joins itself; if the channel stays down, rebuild it.
  if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reportIssue(topic, status, err)
  subscribed.delete(topic)
  setState(everLive ? 'reconnecting' : 'connecting')
  startPolling()
  window.clearTimeout(rebuildTimer)
  // After a few failed rebuilds the cause is probably not a blip (server setup, blocked WebSocket): retry slowly, not every few seconds.
  const tries = ++rebuildTries
  rebuildTimer = window.setTimeout(() => { if (active === ctx && subscribed.size < channels.length) void open(ctx, true) }, tries > 5 ? 60_000 : reconnectDelay(tries) + 4000)
}

async function open(ctx: { workspaceId: string; userId: string }, rebuild = false) {
  if (!supabase) return
  if (rebuild) for (const c of channels) void supabase.removeChannel(c)
  channels = []
  subscribed = new Set()
  if (!rebuild) setState('connecting')
  try { await supabase.realtime.setAuth() } catch { /* token is set again on the next refresh */ }
  if (active !== ctx) return
  for (const topic of [`workspace:${ctx.workspaceId}`, `user:${ctx.userId}`]) {
    const c = supabase.channel(topic, { config: { private: true, broadcast: { self: false, ack: false } } })
    c.on('broadcast', { event: 'change' }, (msg) => {
      if (active !== ctx || !batcher.add(msg.payload)) return
      if (flushTimer === undefined) flushTimer = window.setTimeout(() => void flush(), 200)
    })
    c.subscribe((status, err) => onStatus(topic, status, ctx, err))
    channels.push(c)
  }
}

function close() {
  active = null
  window.clearTimeout(rebuildTimer); window.clearTimeout(flushTimer); window.clearTimeout(resyncTimer); stopPolling(); lastIssue = ''; announced.clear()
  flushTimer = undefined
  batcher = new EventBatcher(CLIENT_ID)
  everLive = false
  rebuildTries = 0
  const old = channels
  channels = []
  subscribed = new Set()
  if (supabase) for (const c of old) void supabase.removeChannel(c) // the socket closes once no channel is left
  setState('off')
}

/** Connects when a signed-in workspace is loaded, disconnects on sign-out or account switch. Call once (Providers). */
export function startRealtime(): () => void {
  if (!supabase) return () => {}
  const evaluate = () => {
    const s = getSession()
    const ctx = s && !s.demo && getHydration() === 'ready' ? syncContext() : null
    if (!ctx) { if (active) close(); return }
    if (active && active.workspaceId === ctx.workspaceId && active.userId === ctx.userId) return
    if (active) close()
    active = ctx
    void open(ctx)
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
    // Background tabs may be throttled or their socket dropped; after a long absence read everything once.
    if (active && hiddenAt && Date.now() - hiddenAt > 60_000) scheduleResync(300)
    hiddenAt = 0
  }
  const offHeartbeat = onRealtimeHeartbeat((s) => { if (active && (s === 'timeout' || s === 'disconnected') && state === 'live') { setState('reconnecting'); startPolling() } })
  const offHydration = subscribeHydration(evaluate)
  const offSession = subscribeSession(evaluate)
  const { data } = supabase.auth.onAuthStateChange(() => window.setTimeout(evaluate, 0))
  document.addEventListener('visibilitychange', onVisibility)
  evaluate()
  return () => { offHeartbeat(); offHydration(); offSession(); data.subscription.unsubscribe(); document.removeEventListener('visibilitychange', onVisibility); close() }
}
