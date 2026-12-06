// One-way mirror: browser workspace -> the user's own Supabase rows. The backend assistant retrieves from Postgres
// (under the user's JWT and RLS), so it needs the notes/tasks/events/reminders there. Writes use only the public anon
// key plus the signed-in session; RLS decides what is allowed. The browser store stays the source of truth for the UI.
import { useSyncExternalStore } from 'react'
import { blocksOf } from '../data/editorDoc'
import { clearTombstones, getSession, getState, getTombstones, subscribe } from '../data/store'
import type { WorkspaceState } from '../data/types'
import { setIdScope, toDbId } from './dbIds'
import { supabase } from './supabase'
import { hydrateWorkspace } from './workspacePull'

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
export const useHydration = () => useSyncExternalStore((l) => { hydrationListeners.add(l); return () => hydrationListeners.delete(l) }, () => hydration, () => hydration)
let hydratedFor: string | null = null

let workspaceId: string | null = null
let userId: string | null = null
const hashes = new Map<string, string>()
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
  const { data: u } = await supabase!.auth.getUser()
  if (!u.user) throw new Error('Not signed in')
  if (userId !== u.user.id) { userId = u.user.id; workspaceId = null; hashes.clear(); hydratedFor = null }
  if (workspaceId) return workspaceId
  const { data, error } = await supabase!.from('workspace_members').select('workspace_id').eq('user_id', u.user.id).limit(1)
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
    try { await hydrateWorkspace(ws, userId!) } catch (e) { setHydration('error'); throw e }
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
      if (hashes.get(key) !== sig) out.push({ item, row, key, sig })
    }
    return out
  }
  const commit = (list: { key: string; sig: string }[]) => list.forEach((c) => hashes.set(c.key, c.sig))

  // profile + settings (the backend enforces ai_enabled / consent from these rows)
  {
    const sig = JSON.stringify([s.profile, s.settings])
    if (hashes.get('profile') !== sig) {
      const tz = validTz(s.profile.timezone) ? s.profile.timezone : 'UTC'
      must(await db.from('profiles').update({ ...(s.profile.name.trim() ? { display_name: str(s.profile.name.trim(), 120) } : {}), timezone: tz }).eq('id', userId!), 'profile')
      must(await db.from('user_settings').update({ theme: s.settings.theme, large_text: s.settings.largeText, high_contrast: s.settings.highContrast, reduce_motion: s.settings.reduceMotion, ai_enabled: s.settings.aiEnabled, ai_cloud_consent: s.settings.aiCloudConsent, ai_minimal_context: s.settings.aiMinimalContext }).eq('user_id', userId!), 'settings')
      hashes.set('profile', sig)
    }
  }

  // remote ids (to delete what no longer exists locally)
  const remoteIds = async (table: string) => {
    const { data, error } = await db.from(table).select('id').eq('workspace_id', ws).range(0, 9999)
    if (error) throw new Error(`${table}: ${error.message}`)
    return (data ?? []).map((r) => r.id as string)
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
  const tagByName = new Map(tagRows.map((t) => [t.name, t.id]))
  const tagSig = JSON.stringify(tagRows.map((t) => t.name).sort())
  if (hashes.get('tags') !== tagSig && tagRows.length) {
    must(await db.from('tags').upsert(tagRows, { onConflict: 'workspace_id,name', ignoreDuplicates: true }), 'tags')
    hashes.set('tags', tagSig)
  }
  if (tagRows.length) {
    // always use the stored ids: a tag with the same name may already exist under a different id
    const { data, error } = await db.from('tags').select('id,name').eq('workspace_id', ws)
    if (error) throw new Error(`tags: ${error.message}`)
    for (const t of data ?? []) tagByName.set(t.name as string, t.id as string)
  }
  const tagIdsOf = (names: string[]) => [...new Set(names.map((n) => n.trim().toLowerCase().slice(0, 60)).filter(Boolean))].map((n) => tagByName.get(n)).filter(Boolean) as string[]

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

  // deletions: children first
  const del = async (table: string, keep: string[]) => {
    const keepSet = new Set(keep)
    const gone = (await remoteIds(table)).filter((r) => !keepSet.has(r))
    // folders: the reparent trigger forbids deleting several in one statement, so go one by one
    const size = table === 'folders' ? 1 : 50
    for (let i = 0; i < gone.length; i += size) must(await db.from(table).delete().in('id', gone.slice(i, i + size)), `${table} delete`)
  }
  const ids = async (xs: { id: string }[]) => Promise.all(xs.map((x) => id(x.id)))
  await del('reminders', await ids(s.reminders))
  await del('calendar_events', await ids(goodEvents))
  await del('tasks', await ids(s.tasks))
  await del('notes', await ids(s.notes))
  await del('folders', await ids(s.folders))
  clearTombstones(tombs) // those deletions have reached the database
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

/** Call once. Mirrors every local change (debounced) while a real Supabase session exists. */
export function startWorkspaceSync(): () => void {
  if (!supabase) return () => {}
  const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void run(), 1500) }
  const unsub = subscribe(schedule)
  const { data } = supabase.auth.onAuthStateChange((_e, session) => {
    if (!session) { workspaceId = null; userId = null; hydratedFor = null; hashes.clear(); setHydration('idle'); setStatus({ state: 'off' }) } else { schedule(); window.setTimeout(() => void run(), 250) }
  })
  schedule()
  return () => { unsub(); data.subscription.unsubscribe(); window.clearTimeout(timer) }
}
