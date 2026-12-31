// Mirror: browser workspace -> the user's own Supabase rows. The backend assistant retrieves from Postgres (under the user's
// JWT and RLS), so it needs the notes/tasks/events/reminders there. Writes use only the public anon key plus the signed-in
// session; RLS decides what is allowed. Changes made elsewhere (other tabs, devices, the server) come back in through
// applyRemoteChanges() / resync(), driven by lib/realtime.ts. Records that arrived that way are never uploaded back, and the
// mirror deletes only records deleted in this browser (tombstones), never rows it simply has not seen yet.
import { useSyncExternalStore } from 'react'
import { blocksOf } from '../data/editorDoc'
import { clearTombstones, getPending, getSession, getState, getTombstones, hasSyncedCopy, ownsWorkspace, replaceState, settlePending, subscribe, subscribeSession } from '../data/store'
import type { WorkspaceState } from '../data/types'
import { hasStoredAuth } from './authStorage'
import { setIdScope, toDbId } from './dbIds'
import { serverNotifications } from './inbox'
import { supabase } from './supabase'
import { applyRemote, type Kind, type RemoteChanges } from './workspaceMerge'
import { fetchRemote, hydrateWorkspace, isMissingColumn } from './workspacePull'

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'ok' | 'error'
  error?: string
  lastOkAt?: number
}

let status: SyncStatus = { state: 'off' }
const listeners = new Set<() => void>()
const setStatus = (s: SyncStatus) => {
  status = s
  listeners.forEach((l) => l())
}
export const useSyncStatus = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => status, () => status)

// The mirror may only write after this account's rows were loaded into the browser; otherwise an empty browser copy
// would look like "the user deleted everything" and the delete step below would remove their database rows.
export type Hydration = 'idle' | 'loading' | 'ready' | 'error'
let hydration: Hydration = 'idle'
const hydrationListeners = new Set<() => void>()
const setHydration = (h: Hydration) => { hydration = h; hydrationListeners.forEach((l) => l()) }
export const getHydration = () => hydration
export const subscribeHydration = (l: () => void) => { hydrationListeners.add(l); return () => { hydrationListeners.delete(l) } }
export const useHydration = () => useSyncExternalStore((l) => { hydrationListeners.add(l); return () => hydrationListeners.delete(l) }, () => hydration, () => hydration)
let hydratedFor: string | null = null
/**
 * True while a signed-in account has nothing to show yet: its workspace was never loaded in this browser and the first load is
 * still running. Sections show skeletons then; with a cached copy they show that copy, and the load stays in the background.
 */
export function useFirstLoad(): boolean {
  const h = useHydration()
  return serverNotifications() && h !== 'ready' && h !== 'error' && !hasSyncedCopy()
}

let workspaceId: string | null = null
let userId: string | null = null
const hashes = new Map<string, string>()
// The record object each row was last written from (or read back as). A record whose object differs has a local edit that has
// not reached the database yet (the store is immutable, so every edit makes a new object).
const committed = new Map<string, object>()
// Tag name -> database id, as last read. Kept between runs so an ordinary save does not read every tag again.
let tagIds = new Map<string, string>()
// Records that came from the database (pull, realtime, resync): the mirror records them as in sync instead of uploading them.
let fromRemote = new WeakSet<object>()
const TABLE_OF: Record<Exclude<Kind, 'notifications'>, string> = { folders: 'folders', notes: 'notes', tasks: 'tasks', events: 'events', reminders: 'reminders' }

/** The signed-in user's ids once their workspace is loaded (realtime subscribes to exactly these). */
export const syncContext = () => (workspaceId && userId && hydratedFor === userId ? { workspaceId, userId } : null)
let timer: number | undefined
let running: Promise<boolean> | null = null
let dirty = false
let lock: Promise<unknown> = Promise.resolve()

/** Runs `fn` while no sync run can start or finish in between (used when the backend creates a record). */
export function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = lock.then(fn, fn)
  lock = next.catch(() => undefined)
  return next
}

const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }
const str = (v: string, max: number) => v.slice(0, max)

async function resolveWorkspace(): Promise<string> {
  // The stored session (renewed first if it ran out) says who this is; authSync.ts has the server confirm it once per visit, and
  // every read and write below is authorised by RLS. Asking the auth server again before each save would add nothing.
  const { data: auth } = await supabase!.auth.getSession()
  const user = auth.session?.user
  if (!user) throw new Error('Not signed in')
  if (!ownsWorkspace(user.id)) throw new Error('The account changed') // never sync one account's copy as another
  if (userId !== user.id) { userId = user.id; workspaceId = null; hashes.clear(); committed.clear(); tagIds = new Map(); fromRemote = new WeakSet(); hydratedFor = null }
  if (workspaceId) return workspaceId
  const { data, error } = await supabase!.from('workspace_members').select('workspace_id').eq('user_id', user.id).limit(1)
  if (error || !data?.length) throw new Error(error?.message ?? 'No workspace found for this account')
  workspaceId = data[0].workspace_id as string
  setIdScope(workspaceId)
  return workspaceId
}

async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<void>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size))
}

type Row = Record<string, unknown>
function must(res: { error: { message: string } | null }, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
}

async function sync(): Promise<void> {
  const ws = await resolveWorkspace()
  if (hydratedFor !== userId) {
    setHydration('loading')
    try {
      const got = await hydrateWorkspace(ws, userId!)
      got.fromDb.forEach((o) => fromRemote.add(o))
      tagIds = new Map(got.tags.map((t) => [t.name, t.id]))
      const { profile, settings } = getState()
      if (got.settingsInSync) hashes.set('profile', JSON.stringify([profile, settings])) // just read: nothing to write back
    } catch (e) { setHydration('error'); throw e }
    hydratedFor = userId
    setHydration('ready')
  }
  const s: WorkspaceState = getState()
  const tombs = getTombstones()
  const db = supabase!
  const id = toDbId
  const noteIds = new Set(s.notes.map((n) => n.id))
  const taskIds = new Set(s.tasks.map((t) => t.id))

  // Per-row change detection: only rows whose serialised form changed are written.
  const changed = async <T extends { id: string }>(table: string, items: T[], build: (x: T) => Promise<unknown>) => {
    const out: { item: T; row: unknown; key: string; sig: string }[] = []
    for (const item of items) {
      const row = await build(item)
      const sig = JSON.stringify(row)
      const key = `${table}:${item.id}`
      if (fromRemote.has(item)) { hashes.set(key, sig); committed.set(key, item); continue } // already what the database holds
      if (hashes.get(key) !== sig) out.push({ item, row, key, sig })
      else committed.set(key, item)
    }
    return out
  }
  const commit = (list: { item: object; key: string; sig: string }[]) => list.forEach((c) => { hashes.set(c.key, c.sig); committed.set(c.key, c.item) })

  // profile + settings (the backend enforces ai_enabled / consent from these rows)
  {
    const sig = JSON.stringify([s.profile, s.settings])
    if (hashes.get('profile') !== sig) {
      const tz = validTz(s.profile.timezone) ? s.profile.timezone : 'UTC'
      must(await db.from('profiles').update({ ...(s.profile.name.trim() ? { display_name: str(s.profile.name.trim(), 120) } : {}), timezone: tz }).eq('id', userId!), 'profile')
      const base = { theme: s.settings.theme, large_text: s.settings.largeText, high_contrast: s.settings.highContrast, reduce_motion: s.settings.reduceMotion, ai_enabled: s.settings.aiEnabled, ai_cloud_consent: s.settings.aiCloudConsent, ai_minimal_context: s.settings.aiMinimalContext }
      const prefs = s.settings.notifyTaskDue === undefined ? {} : { notify_task_due: s.settings.notifyTaskDue, notify_overdue: s.settings.notifyOverdue ?? true, notify_events: s.settings.notifyEvents ?? true, event_lead_minutes: Math.min(1440, Math.max(0, Math.round(s.settings.eventLeadMinutes ?? 10))) }
      let res = await db.from('user_settings').update({ ...base, ...prefs }).eq('user_id', userId!)
      if (isMissingColumn(res.error)) res = await db.from('user_settings').update(base).eq('user_id', userId!) // database not migrated yet
      must(res, 'settings')
      hashes.set('profile', sig)
    }
  }

  // folders (parents first)
  const folderOrder: typeof s.folders = []
  { const seen = new Set<string>(); const byId = new Map(s.folders.map((f) => [f.id, f])); const visit = (f: (typeof s.folders)[number]) => { if (seen.has(f.id)) return; seen.add(f.id); const p = f.parentId ? byId.get(f.parentId) : undefined; if (p) visit(p); folderOrder.push(f) }; s.folders.forEach(visit) }
  const folderSet = new Set(s.folders.map((f) => f.id))
  const fol = await changed('folders', folderOrder, async (f) => ({ id: await id(f.id), workspace_id: ws, parent_id: f.parentId && folderSet.has(f.parentId) ? await id(f.parentId) : null, name: str(f.name.trim() || 'Folder', 120), created_at: f.createdAt }))
  if (fol.length) await chunked(fol, 100, async (p) => must(await db.from('folders').upsert(p.map((x) => x.row as Row), { onConflict: 'id' }), 'folders'))
  commit(fol)

  // tags
  const tagNames = new Set<string>()
  for (const n of s.notes) n.tags.forEach((t) => tagNames.add(t))
  for (const t of s.tasks) t.tags.forEach((x) => tagNames.add(x))
  const tagRows = await Promise.all([...tagNames].map((raw) => ({ raw, name: raw.trim().toLowerCase().slice(0, 60) })).filter((t) => t.name).map(async (t) => ({ id: await id(`tag:${t.name}`), workspace_id: ws, name: t.name })))
  const newTags = tagRows.filter((t) => !tagIds.has(t.name))
  if (newTags.length) {
    must(await db.from('tags').upsert(newTags, { onConflict: 'workspace_id,name', ignoreDuplicates: true }), 'tags')
    // always use the stored ids: a tag with the same name may already exist under a different id
    const { data, error } = await db.from('tags').select('id,name').eq('workspace_id', ws)
    if (error) throw new Error(`tags: ${error.message}`)
    tagIds = new Map((data ?? []).map((t) => [t.name as string, t.id as string]))
  }
  const tagIdsOf = (names: string[]) => [...new Set(names.map((n) => n.trim().toLowerCase().slice(0, 60)).filter(Boolean))].map((n) => tagIds.get(n)).filter(Boolean) as string[]

  // notes (+ blocks + tags)
  const notes = await changed('notes', s.notes, async (n) => ({
    note: { id: await id(n.id), workspace_id: ws, folder_id: n.folderId && folderSet.has(n.folderId) ? await id(n.folderId) : null, title: str(n.title, 500), content_json: n.contentJson, plain_text: n.plainText, favorite: n.favorite, pinned: n.pinned && !n.deletedAt, ai_excluded: n.aiExcluded, created_at: n.createdAt, archived_at: n.archivedAt, deleted_at: n.deletedAt },
    blocks: [...new Map(blocksOf(n.contentJson).map((b, i) => [b.blockId, { block_id: b.blockId, position: i, block_type: b.type, text: b.text }])).values()],
    tags: tagIdsOf(n.tags),
  }))
  await chunked(notes, 25, async (part) => {
    must(await db.from('notes').upsert(part.map((x) => (x.row as { note: Row }).note), { onConflict: 'id' }), 'notes')
    for (const x of part) {
      const r = x.row as { note: Row; blocks: Row[]; tags: string[] }
      const nid = r.note.id as string
      must(await db.from('note_blocks').delete().eq('note_id', nid), 'note_blocks')
      if (r.blocks.length) must(await db.from('note_blocks').insert(r.blocks.map((b) => ({ ...b, workspace_id: ws, note_id: nid }))), 'note_blocks')
      must(await db.from('note_tags').delete().eq('note_id', nid), 'note_tags')
      if (r.tags.length) must(await db.from('note_tags').insert(r.tags.map((t) => ({ workspace_id: ws, note_id: nid, tag_id: t }))), 'note_tags')
    }
  })
  commit(notes)

  // tasks (+ subtasks + tags)
  const tasks = await changed('tasks', s.tasks, async (t) => ({
    task: { id: await id(t.id), workspace_id: ws, title: str(t.title.trim() || 'Untitled task', 500), description: t.description, status: t.status, priority: t.priority, due_date: t.dueDate, due_time: t.dueDate ? t.dueTime : null, timezone: validTz(t.timezone) ? t.timezone : 'UTC', note_id: t.noteId && noteIds.has(t.noteId) ? await id(t.noteId) : null, source_block_id: t.noteId && noteIds.has(t.noteId) ? t.sourceBlockId : null, source_text: t.sourceText, created_at: t.createdAt, completed_at: t.status === 'completed' ? t.completedAt ?? new Date().toISOString() : null },
    subtasks: await Promise.all(t.subtasks.filter((x) => x.title.trim()).map(async (x, i) => ({ id: await id(x.id), title: str(x.title.trim(), 500), done: x.done, position: i }))),
    tags: tagIdsOf(t.tags),
  }))
  await chunked(tasks, 50, async (part) => {
    must(await db.from('tasks').upsert(part.map((x) => (x.row as { task: Row }).task), { onConflict: 'id' }), 'tasks')
    for (const x of part) {
      const r = x.row as { task: Row; subtasks: Row[]; tags: string[] }
      const tid = r.task.id as string
      must(await db.from('subtasks').delete().eq('task_id', tid), 'subtasks')
      if (r.subtasks.length) must(await db.from('subtasks').insert(r.subtasks.map((b) => ({ ...b, workspace_id: ws, task_id: tid }))), 'subtasks')
      must(await db.from('task_tags').delete().eq('task_id', tid), 'task_tags')
      if (r.tags.length) must(await db.from('task_tags').insert(r.tags.map((g) => ({ workspace_id: ws, task_id: tid, tag_id: g }))), 'task_tags')
    }
  })
  commit(tasks)

  // events (rows the schema would reject are skipped instead of failing the whole sync)
  const goodEvents = s.events.filter((e) => e.endDate >= e.startDate && (e.allDay || (!!e.startTime && !!e.endTime && `${e.endDate}T${e.endTime}` > `${e.startDate}T${e.startTime}`)) && e.title.trim())
  const eventSet = new Set(goodEvents.map((e) => e.id))
  const evs = await changed('events', goodEvents, async (e) => ({ id: await id(e.id), workspace_id: ws, title: str(e.title.trim(), 500), description: e.description, all_day: e.allDay, start_date: e.startDate, start_time: e.allDay ? null : e.startTime, end_date: e.endDate, end_time: e.allDay ? null : e.endTime, timezone: validTz(e.timezone) ? e.timezone : 'UTC', created_at: e.createdAt }))
  if (evs.length) await chunked(evs, 100, async (p) => must(await db.from('calendar_events').upsert(p.map((x) => x.row as Row), { onConflict: 'id' }), 'calendar_events'))
  commit(evs)

  // reminders (at most one link is allowed by the schema; dangling links are dropped)
  const rems = await changed('reminders', s.reminders.filter((r) => r.title.trim()), async (r) => {
    const link = r.taskId && taskIds.has(r.taskId) ? { task_id: await id(r.taskId), note_id: null, event_id: null }
      : r.noteId && noteIds.has(r.noteId) ? { task_id: null, note_id: await id(r.noteId), event_id: null }
      : r.eventId && eventSet.has(r.eventId) ? { task_id: null, note_id: null, event_id: await id(r.eventId) }
      : { task_id: null, note_id: null, event_id: null }
    return { id: await id(r.id), workspace_id: ws, title: str(r.title.trim(), 500), ...link, schedule_local: r.scheduleLocal, timezone: validTz(r.timezone) ? r.timezone : 'UTC', repeat: r.repeat, channel: r.channel === 'browser_demo' ? 'web_push' : 'in_app', enabled: r.enabled, disabled_by_task: r.disabledByTask, fired_once: r.firedOnce, next_fire_at: r.nextFireAt, version: r.version, created_at: r.createdAt }
  })
  if (rems.length) await chunked(rems, 100, async (p) => must(await db.from('reminders').upsert(p.map((x) => x.row as Row), { onConflict: 'id' }), 'reminders'))
  commit(rems)

  // deletions: only records deleted in this browser. A row this browser has never seen (made on another device) is never
  // deleted just because it is missing here. Children first; an id that is not in a table is simply not deleted there.
  if (tombs.length) {
    const gone = [...new Set(await Promise.all(tombs.map((t) => id(t))))]
    for (const table of ['reminders', 'calendar_events', 'tasks', 'notes']) {
      for (let i = 0; i < gone.length; i += 50) must(await db.from(table).delete().eq('workspace_id', ws).in('id', gone.slice(i, i + 50)), `${table} delete`)
    }
    // folders: the reparent trigger forbids deleting several in one statement, so go one by one (only ids that are folders)
    const { data: fs, error } = await db.from('folders').select('id').eq('workspace_id', ws).in('id', gone)
    if (error) throw new Error(`folders: ${error.message}`)
    for (const f of fs ?? []) must(await db.from('folders').delete().eq('id', f.id as string), 'folders delete')
    for (const t of tombs) for (const tbl of Object.values(TABLE_OF)) { hashes.delete(`${tbl}:${t}`); committed.delete(`${tbl}:${t}`) }
  }
  clearTombstones(tombs) // those deletions have reached the database
  settlePending(isWaiting)
}

async function run(): Promise<boolean> {
  if (!supabase || !getSession() || getSession()!.demo) { setStatus({ state: 'off' }); return false }
  if (running) { dirty = true; return running }
  running = withSyncLock(async () => {
    setStatus({ ...status, state: 'syncing' })
    try {
      do { dirty = false; await sync() } while (dirty)
      setStatus({ state: 'ok', lastOkAt: Date.now() })
      return true
    } catch (e) {
      tagIds = new Map() // a tag may have gone from the database: read them again on the retry
      if (!hydratedFor && !hasSyncedCopy()) setHydration('error') // nothing cached to show: say so instead of loading forever
      setStatus({ state: 'error', error: e instanceof Error ? e.message : 'Sync failed', lastOkAt: status.lastOkAt })
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void run(), 20_000) // retry later
      return false
    } finally {
      running = null
    }
  })
  return running
}

/** Pushes pending changes now and resolves when the database matches the browser (false when it could not). */
export function flushSync(): Promise<boolean> {
  window.clearTimeout(timer)
  return run()
}

/** True when this browser may hold work the database does not have yet (including when that cannot be told). */
export function hasUnsyncedChanges(): boolean {
  const s = getState()
  if (!hydratedFor) return !hasSyncedCopy() || getTombstones().length > 0 || Object.keys(getPending()).length > 0
  return getTombstones().length > 0 || hashes.get('profile') !== JSON.stringify([s.profile, s.settings])
    || (Object.keys(TABLE_OF) as Exclude<Kind, 'notifications'>[]).some((kind) => s[kind].some((x) => isPending(kind, x)))
}

/** Call once. Mirrors every local change (debounced) while a real Supabase session exists. */
export function startWorkspaceSync(): () => void {
  if (!supabase) return () => {}
  const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(runIfNeeded, 1500) }
  // Once loaded, the workspace only needs a run when something here is waiting to be uploaded; changes made elsewhere arrive
  // through realtime. (Supabase repeats its SIGNED_IN event whenever the tab gets focus.)
  const runIfNeeded = () => { if (!hydratedFor || hasUnsyncedChanges()) void run() }
  const unsub = subscribe(schedule)
  const reset = () => { workspaceId = null; userId = null; hydratedFor = null; hashes.clear(); committed.clear(); tagIds = new Map(); fromRemote = new WeakSet(); setHydration('idle'); setStatus({ state: 'off' }) }
  const unsubSession = subscribeSession(() => { if (!getSession()) reset() }) // also a sign-out in another tab
  const { data } = supabase.auth.onAuthStateChange((_e, session) => {
    if (session) window.setTimeout(runIfNeeded, 0) // not inside the callback: the auth client is still busy
    else if (!hasStoredAuth()) reset() // still stored: it just could not be renewed yet (offline)
  })
  schedule()
  return () => { unsub(); unsubSession(); data.subscription.unsubscribe(); window.clearTimeout(timer) }
}

// ───────────────────────── changes from elsewhere ─────────────────────────
/** True when this browser holds an edit of `item` that has not reached the database yet (or the record was never uploaded). */
function isPending(kind: Kind, item: { id: string }): boolean {
  if (kind === 'notifications') return false
  return committed.get(`${TABLE_OF[kind]}:${item.id}`) !== item
}
/** The same question for an entry of the stored list of edits (store.ts getPending). */
function isWaiting(id: string): boolean {
  const s = getState()
  if (/^(settings|profile)\./.test(id)) return hashes.get('profile') !== JSON.stringify([s.profile, s.settings])
  return (Object.keys(TABLE_OF) as Exclude<Kind, 'notifications'>[]).some((kind) => s[kind].some((x) => x.id === id && isPending(kind, x)))
}
const wasSynced = (kind: Exclude<Kind, 'notifications'>, item: { id: string }) => committed.has(`${TABLE_OF[kind]}:${item.id}`)

async function dbIdMap(st: WorkspaceState): Promise<(localId: string) => string> {
  const m = new Map<string, string>()
  for (const x of [...st.folders, ...st.notes, ...st.tasks, ...st.events, ...st.reminders]) m.set(x.id, await toDbId(x.id))
  return (id) => m.get(id) ?? id
}

/**
 * Applies records read from the database after a realtime event. Runs under the sync lock, so it never interleaves with an
 * upload. Unsent local edits are kept (see applyRemote). Returns false when this account is no longer the one signed in.
 */
export function applyRemoteChanges(ch: RemoteChanges, forUser: string): Promise<boolean> {
  return withSyncLock(() => applyNow(ch, forUser))
}
async function applyNow(ch: RemoteChanges, forUser: string): Promise<boolean> {
  if (userId !== forUser || hydratedFor !== forUser) return false
  for (;;) {
    const cur = getState()
    const got = new Set<object>()
    const next = applyRemote(cur, ch, await dbIdMap(cur), isPending, got)
    if (getState() !== cur) continue // the user edited while ids were computed: apply to the newer state instead
    got.forEach((o) => fromRemote.add(o))
    if (next !== cur) {
      if (ch.settings || ch.profile) hashes.set('profile', JSON.stringify([next.profile, next.settings]))
      replaceState(next)
    }
    return true
  }
}

/**
 * Catches up after the realtime connection was lost (events may have been missed): reads the whole workspace again and applies
 * every difference, including deletions of records this browser had in sync. Records with unsent local edits are kept, and
 * records deleted here but not yet in the database stay deleted.
 */
export async function resync(forUser: string): Promise<boolean> {
  const ctx = syncContext()
  if (!ctx || ctx.userId !== forUser) return false
  const remote = await fetchRemote(ctx.workspaceId, ctx.userId)
  const tombs = new Set(await Promise.all(getTombstones().map(toDbId)))
  const alive = <T extends { id: string }>(xs: T[]) => xs.filter((x) => !tombs.has(x.id))
  return withSyncLock(async () => {
    if (userId !== forUser) return false
    const cur = getState()
    const dbOf = await dbIdMap(cur)
    const missing = <T extends { id: string }>(kind: Exclude<Kind, 'notifications'>, loc: T[], rem: { id: string }[]) => {
      const there = new Set(rem.map((r) => r.id))
      return loc.filter((x) => wasSynced(kind, x) && !isPending(kind, x) && !there.has(dbOf(x.id))).map((x) => dbOf(x.id))
    }
    const inbox = remote.notifications
    const ch: RemoteChanges = {
      folders: alive(remote.folders), notes: alive(remote.notes), tasks: alive(remote.tasks), events: alive(remote.events), reminders: alive(remote.reminders),
      notifications: inbox ?? undefined, settings: remote.settings, profile: remote.profile,
      deleted: {
        folders: missing('folders', cur.folders, remote.folders), notes: missing('notes', cur.notes, remote.notes), tasks: missing('tasks', cur.tasks, remote.tasks),
        events: missing('events', cur.events, remote.events), reminders: missing('reminders', cur.reminders, remote.reminders),
        notifications: inbox ? cur.notifications.filter((n) => n.delivery === 'server' && !inbox.some((r) => r.id === n.id)).map((n) => n.id) : [],
      },
    }
    if (getState() !== cur) return applyNow({ ...ch, deleted: undefined }, forUser) // edited meanwhile: apply rows, skip the deletion pass
    const got = new Set<object>()
    const next = applyRemote(cur, ch, dbOf, isPending, got)
    got.forEach((o) => fromRemote.add(o))
    if (next !== cur) { hashes.set('profile', JSON.stringify([next.profile, next.settings])); replaceState(next) }
    return true
  })
}
