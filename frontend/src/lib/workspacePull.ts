// Loads the signed-in user's workspace from Supabase (RLS limits every query to their own rows) and merges it into the
// browser store. This runs before the one-way mirror is allowed to write, so an empty browser can never wipe database rows.
import { getState, getTombstones, replaceState } from '../data/store'
import type { CalendarEvent, Folder, Note, Reminder, Settings, Task, WorkspaceState } from '../data/types'
import { toDbId } from './dbIds'
import { supabase } from './supabase'
import { LEGACY_SEED, mergeWorkspace, removeUntouchedSeed, type Remote } from './workspaceMerge'

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function all(table: string, select: string, filter: (q: any) => any): Promise<R[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: R[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(supabase!.from(table).select(select)).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data as R[]))
    if ((data as R[]).length < 1000) return out
  }
}

const hm = (t: string | null) => (t ? String(t).slice(0, 5) : null)

export async function fetchRemote(workspaceId: string, userId: string): Promise<Remote> {
  const ws = (q: any) => q.eq('workspace_id', workspaceId) // eslint-disable-line @typescript-eslint/no-explicit-any
  const [folders, notes, tags, noteTags, tasks, subtasks, taskTags, events, reminders, profile, settings] = await Promise.all([
    all('folders', 'id,parent_id,name,created_at', ws),
    all('notes', 'id,folder_id,title,content_json,plain_text,favorite,pinned,ai_excluded,revision,created_at,updated_at,archived_at,deleted_at', ws),
    all('tags', 'id,name', ws),
    all('note_tags', 'note_id,tag_id', ws),
    all('tasks', 'id,title,description,status,priority,due_date,due_time,timezone,note_id,source_block_id,source_text,created_at,completed_at', ws),
    all('subtasks', 'id,task_id,title,done,position', ws),
    all('task_tags', 'task_id,tag_id', ws),
    all('calendar_events', 'id,title,description,all_day,start_date,start_time,end_date,end_time,timezone,created_at', ws),
    all('reminders', 'id,title,task_id,note_id,event_id,schedule_local,timezone,repeat,channel,enabled,disabled_by_task,fired_once,next_fire_at,version,created_at', ws),
    supabase!.from('profiles').select('display_name,timezone').eq('id', userId).maybeSingle(),
    supabase!.from('user_settings').select('theme,large_text,high_contrast,reduce_motion,ai_enabled,ai_cloud_consent,ai_minimal_context').eq('user_id', userId).maybeSingle(),
  ])
  const tagName = new Map(tags.map((t) => [t.id as string, t.name as string]))
  const namesFor = (rows: R[], key: string) => {
    const m = new Map<string, string[]>()
    for (const r of rows) { const n = tagName.get(r.tag_id); if (n) m.set(r[key], [...(m.get(r[key]) ?? []), n]) }
    return m
  }
  const noteTagNames = namesFor(noteTags, 'note_id')
  const taskTagNames = namesFor(taskTags, 'task_id')
  const subsByTask = new Map<string, R[]>()
  for (const s of [...subtasks].sort((a, b) => a.position - b.position)) subsByTask.set(s.task_id, [...(subsByTask.get(s.task_id) ?? []), s])

  return {
    folders: folders.map((r): Folder => ({ id: r.id, name: r.name, parentId: r.parent_id, createdAt: r.created_at })),
    notes: notes.map((r): Note => ({ id: r.id, folderId: r.folder_id, title: r.title, contentJson: r.content_json, plainText: r.plain_text, tags: noteTagNames.get(r.id) ?? [], favorite: r.favorite, pinned: r.pinned, aiExcluded: r.ai_excluded, revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at, deletedAt: r.deleted_at })),
    tasks: tasks.map((r): Task => ({ id: r.id, title: r.title, description: r.description, status: r.status, priority: r.priority, dueDate: r.due_date, dueTime: hm(r.due_time), timezone: r.timezone, subtasks: (subsByTask.get(r.id) ?? []).map((s) => ({ id: s.id, title: s.title, done: s.done })), tags: taskTagNames.get(r.id) ?? [], noteId: r.note_id, sourceBlockId: r.source_block_id, sourceText: r.source_text, createdAt: r.created_at, completedAt: r.completed_at })),
    events: events.map((r): CalendarEvent => ({ id: r.id, title: r.title, description: r.description, allDay: r.all_day, startDate: r.start_date, startTime: hm(r.start_time), endDate: r.end_date, endTime: hm(r.end_time), timezone: r.timezone, createdAt: r.created_at })),
    reminders: reminders.map((r): Reminder => ({ id: r.id, title: r.title, taskId: r.task_id, noteId: r.note_id, eventId: r.event_id, scheduleLocal: String(r.schedule_local).slice(0, 16), timezone: r.timezone, repeat: r.repeat, channel: r.channel === 'web_push' ? 'browser_demo' : 'in_app', enabled: r.enabled, disabledByTask: r.disabled_by_task, firedOnce: r.fired_once, nextFireAt: r.next_fire_at, version: r.version, createdAt: r.created_at })),
    profile: { name: profile.data?.display_name ?? undefined, timezone: profile.data?.timezone ?? undefined },
    settings: settings.data ? ({ theme: settings.data.theme, largeText: settings.data.large_text, highContrast: settings.data.high_contrast, reduceMotion: settings.data.reduce_motion, aiEnabled: settings.data.ai_enabled, aiCloudConsent: settings.data.ai_cloud_consent, aiMinimalContext: settings.data.ai_minimal_context } as Settings) : null,
  }
}

const idsOf = (st: WorkspaceState) => [...st.folders, ...st.notes, ...st.tasks, ...st.events, ...st.reminders].map((x) => x.id)

/** Pulls the user's rows, merges them with the browser copy, drops untouched demo fixtures, and stores the result. */
export async function hydrateWorkspace(workspaceId: string, userId: string): Promise<void> {
  // Rows the user deletes while the pull is in flight must not come back from the (older) remote copy.
  const before = new Set(await Promise.all(idsOf(getState()).map(toDbId)))
  const remote = await fetchRemote(workspaceId, userId)
  const local: WorkspaceState = getState()
  const ids = new Map<string, string>()
  const everyId = idsOf(local)
  for (const id of [...everyId, ...Object.keys(LEGACY_SEED.folders), ...Object.keys(LEGACY_SEED.notes), ...Object.keys(LEGACY_SEED.tasks)]) ids.set(id, await toDbId(id))
  const still = new Set(everyId.map((id) => ids.get(id)))
  const tombs = await Promise.all(getTombstones().map(toDbId))
  const deletedMeanwhile = new Set([...[...before].filter((id) => !still.has(id)), ...tombs])
  const keep = <T extends { id: string }>(xs: T[]) => xs.filter((x) => !deletedMeanwhile.has(x.id))
  const pruned: Remote = { ...remote, folders: keep(remote.folders), notes: keep(remote.notes), tasks: keep(remote.tasks), events: keep(remote.events), reminders: keep(remote.reminders) }
  const merged = removeUntouchedSeed(mergeWorkspace(local, pruned, (id) => ids.get(id) ?? id))
  replaceState(merged)
}
