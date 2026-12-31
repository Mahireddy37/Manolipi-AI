// Loads the signed-in user's workspace from Supabase (RLS limits every query to their own rows) and merges it into the
// browser store. This runs before the one-way mirror is allowed to write, so an empty browser can never wipe database rows.
// The same row mappers serve realtime updates (fetchRecords), which read only the records an event named.
import { addTombstones, getPending, getState, getTombstones, hasSyncedCopy, markSynced, replaceState, workspaceKey } from '../data/store'
import type { AppNotification, CalendarEvent, Folder, Note, Reminder, Settings, Task, WorkspaceState } from '../data/types'
import { toDbId } from './dbIds'
import { supabase } from './supabase'
import { LEGACY_SEED, mergeWorkspace, removeUntouchedSeed, type Remote } from './workspaceMerge'

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
type Q = any // eslint-disable-line @typescript-eslint/no-explicit-any

async function all(table: string, select: string, filter: (q: Q) => Q): Promise<R[]> {
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(supabase!.from(table).select(select)).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data as R[]))
    if ((data as R[]).length < 1000) return out
  }
}

const hm = (t: string | null) => (t ? String(t).slice(0, 5) : null)
/** Postgres "column does not exist" / PostgREST "unknown column": the database is older than this app (migration pending). */
export const isMissingColumn = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist/i.test(e.message ?? ''))

const COLS = {
  folders: 'id,parent_id,name,created_at',
  notes: 'id,folder_id,title,content_json,plain_text,favorite,pinned,ai_excluded,revision,created_at,updated_at,archived_at,deleted_at',
  tasks: 'id,title,description,status,priority,due_date,due_time,timezone,note_id,source_block_id,source_text,created_at,completed_at',
  events: 'id,title,description,all_day,start_date,start_time,end_date,end_time,timezone,created_at',
  reminders: 'id,title,task_id,note_id,event_id,schedule_local,timezone,repeat,channel,enabled,disabled_by_task,fired_once,next_fire_at,version,created_at',
  notifications: 'id,kind,category,title,body,link_path,state,snooze_until,delivered_at,seen_at,push_state,device_receipt,device_receipt_at',
  notificationsBasic: 'id,kind,title,body,link_path,state,snooze_until,delivered_at,seen_at',
  settings: 'theme,large_text,high_contrast,reduce_motion,ai_enabled,ai_cloud_consent,ai_minimal_context,notify_task_due,notify_overdue,notify_events,event_lead_minutes',
  settingsBasic: 'theme,large_text,high_contrast,reduce_motion,ai_enabled,ai_cloud_consent,ai_minimal_context',
}

const tagIndex = (tags: R[], links: R[], key: string) => {
  const name = new Map(tags.map((t) => [t.id as string, t.name as string]))
  const m = new Map<string, string[]>()
  for (const r of links) { const n = name.get(r.tag_id); if (n) m.set(r[key], [...(m.get(r[key]) ?? []), n]) }
  return m
}
const subIndex = (subtasks: R[]) => {
  const m = new Map<string, R[]>()
  for (const s of [...subtasks].sort((a, b) => a.position - b.position)) m.set(s.task_id, [...(m.get(s.task_id) ?? []), s])
  return m
}

export const mapFolder = (r: R): Folder => ({ id: r.id, name: r.name, parentId: r.parent_id, createdAt: r.created_at })
export const mapNote = (r: R, tags: string[]): Note => ({ id: r.id, folderId: r.folder_id, title: r.title, contentJson: r.content_json, plainText: r.plain_text, tags, favorite: r.favorite, pinned: r.pinned, aiExcluded: r.ai_excluded, revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at, deletedAt: r.deleted_at })
export const mapTask = (r: R, subs: R[], tags: string[]): Task => ({ id: r.id, title: r.title, description: r.description, status: r.status, priority: r.priority, dueDate: r.due_date, dueTime: hm(r.due_time), timezone: r.timezone, subtasks: subs.map((s) => ({ id: s.id, title: s.title, done: s.done })), tags, noteId: r.note_id, sourceBlockId: r.source_block_id, sourceText: r.source_text, createdAt: r.created_at, completedAt: r.completed_at })
export const mapEvent = (r: R): CalendarEvent => ({ id: r.id, title: r.title, description: r.description, allDay: r.all_day, startDate: r.start_date, startTime: hm(r.start_time), endDate: r.end_date, endTime: hm(r.end_time), timezone: r.timezone, createdAt: r.created_at })
export const mapReminder = (r: R): Reminder => ({ id: r.id, title: r.title, taskId: r.task_id, noteId: r.note_id, eventId: r.event_id, scheduleLocal: String(r.schedule_local).slice(0, 16), timezone: r.timezone, repeat: r.repeat, channel: r.channel === 'web_push' ? 'browser_demo' : 'in_app', enabled: r.enabled, disabledByTask: r.disabled_by_task, firedOnce: r.fired_once, nextFireAt: r.next_fire_at, version: r.version, createdAt: r.created_at })
export const mapNotification = (r: R): AppNotification => ({
  id: r.id, kind: r.kind, reminderId: null, occurrenceAt: null, snoozeParentId: null, title: r.title, body: r.body ?? '', link: r.link_path ?? null,
  firedAt: r.delivered_at, state: r.state, snoozeUntil: r.snooze_until ?? null, seenAt: r.seen_at ?? null, delivery: 'server',
  category: r.category ?? (r.kind === 'test' ? 'test' : r.kind === 'system' ? 'system' : 'reminder'), push: r.push_state, deviceReceipt: r.device_receipt ?? null, deviceReceiptAt: r.device_receipt_at ?? null,
})
export const mapSettings = (d: R): Settings => ({
  theme: d.theme, largeText: d.large_text, highContrast: d.high_contrast, reduceMotion: d.reduce_motion, aiEnabled: d.ai_enabled, aiCloudConsent: d.ai_cloud_consent, aiMinimalContext: d.ai_minimal_context,
  ...(d.notify_task_due === undefined ? {} : { notifyTaskDue: d.notify_task_due, notifyOverdue: d.notify_overdue, notifyEvents: d.notify_events, eventLeadMinutes: d.event_lead_minutes }),
})

/** The inbox: the newest 200 notifications (null when the table cannot be read; the caller then keeps what it has). */
export async function fetchNotifications(workspaceId: string, ids?: string[]): Promise<AppNotification[] | null> {
  const run = (cols: string) => {
    let q = supabase!.from('notifications').select(cols).eq('workspace_id', workspaceId)
    if (ids) q = q.in('id', ids)
    return q.order('delivered_at', { ascending: false }).limit(200)
  }
  let res = await run(COLS.notifications)
  if (isMissingColumn(res.error)) res = await run(COLS.notificationsBasic)
  if (res.error) return null
  return (res.data as unknown as R[]).map(mapNotification)
}

export async function fetchSettings(userId: string): Promise<Settings | null> {
  let res = await supabase!.from('user_settings').select(COLS.settings).eq('user_id', userId).maybeSingle()
  if (isMissingColumn(res.error)) res = await supabase!.from('user_settings').select(COLS.settingsBasic).eq('user_id', userId).maybeSingle()
  if (res.error) throw new Error(`user_settings: ${res.error.message}`)
  return res.data ? mapSettings(res.data as R) : null
}

export async function fetchRemote(workspaceId: string, userId: string): Promise<Remote> {
  const ws = (q: Q) => q.eq('workspace_id', workspaceId)
  const [folders, notes, tags, noteTags, tasks, subtasks, taskTags, events, reminders, profile, settings, notifications] = await Promise.all([
    all('folders', COLS.folders, ws),
    all('notes', COLS.notes, ws),
    all('tags', 'id,name', ws),
    all('note_tags', 'note_id,tag_id', ws),
    all('tasks', COLS.tasks, ws),
    all('subtasks', 'id,task_id,title,done,position', ws),
    all('task_tags', 'task_id,tag_id', ws),
    all('calendar_events', COLS.events, ws),
    all('reminders', COLS.reminders, ws),
    supabase!.from('profiles').select('display_name,timezone').eq('id', userId).maybeSingle(),
    fetchSettings(userId),
    fetchNotifications(workspaceId),
  ])
  const noteTagNames = tagIndex(tags, noteTags, 'note_id')
  const taskTagNames = tagIndex(tags, taskTags, 'task_id')
  const subs = subIndex(subtasks)
  return {
    folders: folders.map(mapFolder),
    notes: notes.map((r) => mapNote(r, noteTagNames.get(r.id) ?? [])),
    tasks: tasks.map((r) => mapTask(r, subs.get(r.id) ?? [], taskTagNames.get(r.id) ?? [])),
    events: events.map(mapEvent),
    reminders: reminders.map(mapReminder),
    profile: { name: profile.data?.display_name ?? undefined, timezone: profile.data?.timezone ?? undefined },
    settings,
    notifications,
    tags: tags as { id: string; name: string }[],
  }
}

export type TableKey = 'folders' | 'notes' | 'tasks' | 'events' | 'reminders' | 'notifications'
const TABLE: Record<Exclude<TableKey, 'notifications'>, string> = { folders: 'folders', notes: 'notes', tasks: 'tasks', events: 'calendar_events', reminders: 'reminders' }

/**
 * Reads only the named records (database ids), with their tags and subtasks. Ids that come back missing were deleted (or are
 * no longer visible to this user); the caller treats them as deletions.
 */
export async function fetchRecords(workspaceId: string, want: Partial<Record<TableKey, string[]>>): Promise<Partial<Record<TableKey, unknown[]>>> {
  const out: Partial<Record<TableKey, unknown[]>> = {}
  const byIds = (ids: string[]) => (q: Q) => q.eq('workspace_id', workspaceId).in('id', ids)
  const jobs: Promise<void>[] = []
  const needTags = !!(want.notes?.length || want.tasks?.length)
  const tagsP = needTags ? all('tags', 'id,name', (q) => q.eq('workspace_id', workspaceId)) : Promise.resolve([])
  if (want.folders?.length) jobs.push(all('folders', COLS.folders, byIds(want.folders)).then((r) => { out.folders = r.map(mapFolder) }))
  if (want.events?.length) jobs.push(all(TABLE.events, COLS.events, byIds(want.events)).then((r) => { out.events = r.map(mapEvent) }))
  if (want.reminders?.length) jobs.push(all('reminders', COLS.reminders, byIds(want.reminders)).then((r) => { out.reminders = r.map(mapReminder) }))
  if (want.notes?.length) {
    const ids = want.notes
    jobs.push(Promise.all([all('notes', COLS.notes, byIds(ids)), all('note_tags', 'note_id,tag_id', (q) => q.eq('workspace_id', workspaceId).in('note_id', ids)), tagsP])
      .then(([rows, links, tags]) => { const t = tagIndex(tags, links, 'note_id'); out.notes = rows.map((r) => mapNote(r, t.get(r.id) ?? [])) }))
  }
  if (want.tasks?.length) {
    const ids = want.tasks
    jobs.push(Promise.all([all('tasks', COLS.tasks, byIds(ids)), all('subtasks', 'id,task_id,title,done,position', (q) => q.eq('workspace_id', workspaceId).in('task_id', ids)), all('task_tags', 'task_id,tag_id', (q) => q.eq('workspace_id', workspaceId).in('task_id', ids)), tagsP])
      .then(([rows, subs, links, tags]) => { const s = subIndex(subs); const t = tagIndex(tags, links, 'task_id'); out.tasks = rows.map((r) => mapTask(r, s.get(r.id) ?? [], t.get(r.id) ?? [])) }))
  }
  if (want.notifications?.length) jobs.push(fetchNotifications(workspaceId, want.notifications).then((r) => { if (r) out.notifications = r }))
  await Promise.all(jobs)
  return out
}

const idsOf = (st: WorkspaceState) => [...st.folders, ...st.notes, ...st.tasks, ...st.events, ...st.reminders].map((x) => x.id)

/**
 * Pulls the user's rows, merges them with the browser copy, drops untouched demo fixtures, and stores the result.
 * Returns the records that came from the database unchanged (the mirror must not upload those back), whether settings and
 * profile are also as the database holds them, and the workspace's tags.
 */
export async function hydrateWorkspace(workspaceId: string, userId: string): Promise<{ fromDb: Set<object>; settingsInSync: boolean; tags: { id: string; name: string }[] }> {
  const owner = workspaceKey()
  // Rows the user deletes while the pull is in flight must not come back from the (older) remote copy.
  const before = new Set(await Promise.all(idsOf(getState()).map(toDbId)))
  const remote = await fetchRemote(workspaceId, userId)
  const local: WorkspaceState = getState()
  const ids = new Map<string, string>()
  const everyId = idsOf(local)
  for (const id of [...everyId, ...Object.keys(LEGACY_SEED.folders), ...Object.keys(LEGACY_SEED.notes), ...Object.keys(LEGACY_SEED.tasks)]) ids.set(id, await toDbId(id))
  if (workspaceKey() !== owner) throw new Error('The account changed while loading') // e.g. Sign out: these rows must not be stored
  const still = new Set(everyId.map((id) => ids.get(id)))
  const tombs = await Promise.all(getTombstones().map(toDbId))
  const deletedMeanwhile = new Set([...[...before].filter((id) => !still.has(id)), ...tombs])
  const keep = <T extends { id: string }>(xs: T[]) => xs.filter((x) => !deletedMeanwhile.has(x.id))
  const pruned: Remote = { ...remote, folders: keep(remote.folders), notes: keep(remote.notes), tasks: keep(remote.tasks), events: keep(remote.events), reminders: keep(remote.reminders) }
  const fromDb = new Set<object>()
  const mergedAll = mergeWorkspace(local, pruned, (id) => ids.get(id) ?? id, fromDb, {
    pending: getPending(),
    // Everyone can read their own settings row; without it the reads were not made as this user, so "missing" proves nothing.
    dropMissing: hasSyncedCopy() && remote.settings !== null,
  })
  const merged = removeUntouchedSeed(mergedAll)
  // Seed fixtures removed here must also go from the database: the mirror deletes only what is tombstoned.
  const gone = idsOf(mergedAll).filter((id) => !new Set(idsOf(merged)).has(id))
  if (gone.length) addTombstones(gone)
  replaceState(merged)
  markSynced()
  const p = getPending()
  const settingsInSync = !!remote.settings && !!remote.profile.name && !!remote.profile.timezone && !Object.keys(p).some((k) => /^(settings|profile)\./.test(k))
  return { fromDb, settingsInSync, tags: remote.tags ?? [] }
}
