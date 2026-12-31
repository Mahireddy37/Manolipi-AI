// Pure helpers that combine the user's database rows with the browser copy. No browser APIs, so they are unit-testable.
// The database is the source of truth: a row that exists remotely replaces its local twin (notes: the newer edit wins),
// and rows that exist only locally are kept so the one-way mirror can still upload them. Nothing is deleted here.
import type { AppNotification, CalendarEvent, Folder, Note, Profile, Reminder, Settings, Task, WorkspaceState as AppState } from '../data/types'

/** Ids the old demo seed used for its fixture records (before the seed was removed). */
export const LEGACY_SEED = {
  folders: { 'folder-work': 'Work', 'folder-projects': 'Projects', 'folder-personal': 'Personal' } as Record<string, string>,
  notes: { 'note-welcome': 'Welcome to MindFlow AI', 'note-sprint': 'API sprint meeting', 'note-python': 'Python study plan' } as Record<string, string>,
  tasks: { 'task-seed-overdue': { title: 'Send weekly status update', status: 'backlog' }, 'task-seed-today': { title: 'Plan the week', status: 'in_progress' } } as Record<string, { title: string; status: string }>,
}

export interface Remote {
  folders: Folder[]; notes: Note[]; tasks: Task[]; events: CalendarEvent[]; reminders: Reminder[]
  profile: Partial<Profile>; settings: Settings | null
  tags?: { id: string; name: string }[]
  /** The server inbox (null: could not be read, keep the local list). */
  notifications?: AppNotification[] | null
}

type Ent = { id: string }

/** What the browser knows about its own copy (store.ts). Without it, every local-only record is kept and database rows win. */
export interface CacheInfo {
  /** Edits that have not reached the database: record id (or `settings.<field>`, `profile.<field>`) -> time of the edit. */
  pending: Record<string, number>
  /** True when the copy was loaded from the database before: a record missing there, with no pending edit, was deleted elsewhere. */
  dropMissing: boolean
}

/**
 * `fromDb` (optional) collects every record taken unchanged from the database, so the mirror knows not to upload it back.
 * The cached workspace can be edited while the database copy is still being read, so an edit listed in `cache.pending` wins.
 */
export function mergeWorkspace(local: AppState, remote: Remote, dbOf: (localId: string) => string, fromDb?: Set<object>, cache: CacheInfo = { pending: {}, dropMissing: false }): AppState {
  const { pending, dropMissing } = cache
  const finalId = new Map<string, string>() // db id -> id used in the browser
  // a seed row that exists only in the database still maps back to its seed id, so it can be recognised below
  for (const id of [...Object.keys(LEGACY_SEED.folders), ...Object.keys(LEGACY_SEED.notes), ...Object.keys(LEGACY_SEED.tasks)]) finalId.set(dbOf(id), id)
  for (const list of [local.folders, local.notes, local.tasks, local.events, local.reminders] as Ent[][]) for (const x of list) finalId.set(dbOf(x.id), x.id)
  const fid = (db: string | null) => (db ? (finalId.get(db) ?? db) : null)
  const mine = (db: string) => finalId.get(db) ?? db

  const merge = <T extends Ent>(loc: T[], rem: T[], remap: (r: T) => T, pick: (l: T, r: T) => T = (l, r) => (l.id in pending ? l : r)): T[] => {
    const remBy = new Map(rem.map((r) => [r.id, r]))
    const seen = new Set<string>()
    const out: T[] = []
    for (const l of loc) {
      const key = dbOf(l.id)
      seen.add(key)
      const r = remBy.get(key)
      if (!r) { if (!dropMissing || l.id in pending) out.push(l); continue }
      const chosen = pick(l, remap(r))
      const kept = chosen === l || same(chosen, l) ? l : chosen // an identical record stays the same object: nothing re-renders
      if (chosen !== l) fromDb?.add(kept)
      out.push(kept)
    }
    for (const r of rem) if (!seen.has(r.id)) { const m = remap(r); fromDb?.add(m); out.push(m) }
    return out
  }

  const folders = merge(local.folders, remote.folders, (r) => ({ ...r, id: mine(r.id), parentId: fid(r.parentId) }))
  // The mirror does not upload the browser's revision counter, so a row it wrote reads back as revision 1. Keep the higher
  // count: an edited note must never look untouched (removeUntouchedSeed would otherwise delete an edited demo note).
  const notes = merge(local.notes, remote.notes, (r) => ({ ...r, id: mine(r.id), folderId: fid(r.folderId) }), (l, r) => (l.updatedAt > r.updatedAt || (pending[l.id] ?? 0) > Date.parse(r.updatedAt) ? l
    // text changed elsewhere: a higher revision tells an editor that already shows the cached text (as in applyRemote)
    : { ...r, revision: Math.max(sameDoc(l.contentJson, r.contentJson) ? l.revision : l.revision + 1, r.revision) }))
  const tasks = merge(local.tasks, remote.tasks, (r) => ({ ...r, id: mine(r.id), noteId: fid(r.noteId), subtasks: r.subtasks.map((s) => ({ ...s, id: mine(s.id) })) }))
  const events = merge(local.events, remote.events, (r) => ({ ...r, id: mine(r.id) }))
  const reminders = merge(local.reminders, remote.reminders, (r) => ({ ...r, id: mine(r.id), taskId: fid(r.taskId), noteId: fid(r.noteId), eventId: fid(r.eventId) }))

  const edited = <T extends object>(kind: string, o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([f]) => `${kind}.${f}` in pending)) as Partial<T>
  return {
    ...local, folders, notes, tasks, events, reminders,
    notifications: remote.notifications ?? local.notifications,
    profile: { ...local.profile, name: remote.profile.name || local.profile.name, timezone: remote.profile.timezone || local.profile.timezone, ...edited('profile', local.profile) },
    settings: remote.settings ? { ...remote.settings, ...edited('settings', local.settings) } : local.settings,
  }
}

/**
 * Removes the old demo fixtures, but only records that are positively identified as untouched seed data:
 * the fixed seed id AND still unedited (note revision 1, task title/status unchanged, no subtasks). A seed record the
 * user built on (a task or reminder links to it, or it has edits) is kept. Folders go only when nothing is left in them.
 */
export function removeUntouchedSeed(s: AppState): AppState {
  const linkedNotes = new Set<string>([...s.tasks.map((t) => t.noteId), ...s.reminders.map((r) => r.noteId)].filter(Boolean) as string[])
  const linkedTasks = new Set(s.reminders.map((r) => r.taskId).filter(Boolean) as string[])
  const notes = s.notes.filter((n) => !(LEGACY_SEED.notes[n.id] === n.title && n.revision === 1 && !linkedNotes.has(n.id)))
  const tasks = s.tasks.filter((t) => {
    const seed = LEGACY_SEED.tasks[t.id]
    return !(seed && seed.title === t.title && seed.status === t.status && t.subtasks.length === 0 && !linkedTasks.has(t.id))
  })
  let folders = s.folders
  for (let pass = 0; pass < 3; pass++) {
    const used = new Set<string>([...notes.map((n) => n.folderId), ...folders.map((f) => f.parentId)].filter(Boolean) as string[])
    folders = folders.filter((f) => !(LEGACY_SEED.folders[f.id] === f.name && !used.has(f.id)))
  }
  if (notes.length === s.notes.length && tasks.length === s.tasks.length && folders.length === s.folders.length) return s
  return { ...s, notes, tasks, folders }
}

// ───────────────────────── realtime ─────────────────────────
export type Kind = 'folders' | 'notes' | 'tasks' | 'events' | 'reminders' | 'notifications'
type Rec = { id: string }

/** Records read from the database after a realtime event (or a resync), plus database ids that no longer exist there. */
export interface RemoteChanges {
  folders?: Folder[]; notes?: Note[]; tasks?: Task[]; events?: CalendarEvent[]; reminders?: Reminder[]; notifications?: AppNotification[]
  deleted?: Partial<Record<Kind, string[]>>
  settings?: Settings | null
  profile?: Partial<Profile>
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Postgres (jsonb) reorders object keys, so documents are compared with their keys sorted. */
const sorted = (_k: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
const sameDoc = (a: unknown, b: unknown) => same(a, b) || JSON.stringify(a, sorted) === JSON.stringify(b, sorted)
const withoutRevision = (n: Note) => ({ ...n, revision: 0 })

/**
 * Applies changes made elsewhere (another tab, device or the server) to the browser copy, record by record:
 *  - a record this browser has not uploaded yet (`isPending`) is kept as it is: the user's newer edit wins and is uploaded next;
 *  - an identical record is left untouched (no re-render, no flicker);
 *  - otherwise the database version replaces it. A changed note gets a higher revision, so an open editor notices it and
 *    never silently overwrites it (see NoteEditor);
 *  - deletions remove the record (a deletion elsewhere wins over an unsent local edit; otherwise the edit would resurrect it).
 * Every record taken from the database is added to `fromRemote`, so the mirror does not send it back. Returns `local` itself
 * when nothing changed. Because each event is answered by reading the current row, order and duplicates of events do not matter.
 */
export function applyRemote(local: AppState, ch: RemoteChanges, dbOf: (localId: string) => string, isPending: (kind: Kind, item: Rec) => boolean, fromRemote: Set<object>): AppState {
  const finalId = new Map<string, string>()
  for (const list of [local.folders, local.notes, local.tasks, local.events, local.reminders] as Rec[][]) for (const x of list) finalId.set(dbOf(x.id), x.id)
  const mine = (db: string) => finalId.get(db) ?? db
  const fid = (db: string | null) => (db ? mine(db) : null)
  let changed = false

  const apply = <T extends Rec>(kind: Kind, loc: T[], rem: T[] | undefined, remap: (r: T, existing: T | undefined) => T, eq: (a: T, b: T) => boolean = same): T[] => {
    const gone = new Set(ch.deleted?.[kind] ?? [])
    if (!rem?.length && !gone.size) return loc
    const key = kind === 'notifications' ? (id: string) => id : dbOf
    const byDb = new Map(loc.map((x, i) => [key(x.id), i]))
    let out = loc
    const edit = () => { if (out === loc) out = [...loc] }
    for (const r of rem ?? []) {
      const i = byDb.get(r.id)
      const existing = i === undefined ? undefined : out[i]
      if (existing && isPending(kind, existing)) continue
      const next = remap(r, existing)
      if (existing && eq(existing, next)) continue
      fromRemote.add(next)
      edit()
      if (i === undefined) { byDb.set(r.id, out.length); out.push(next) } else out[i] = next
    }
    if (gone.size) {
      const kept = out.filter((x) => !gone.has(key(x.id)))
      if (kept.length !== out.length) out = kept
    }
    if (out !== loc) changed = true
    return out
  }

  const folders = apply('folders', local.folders, ch.folders, (r) => ({ ...r, id: mine(r.id), parentId: fid(r.parentId) }))
  const notes = apply('notes', local.notes, ch.notes,
    (r, e) => { const n = { ...r, id: mine(r.id), folderId: fid(r.folderId) }; return e ? { ...n, revision: same(withoutRevision(e), withoutRevision(n)) ? e.revision : Math.max(e.revision, n.revision) + 1 } : n },
    (a, b) => same(withoutRevision(a), withoutRevision(b)))
  const tasks = apply('tasks', local.tasks, ch.tasks, (r) => ({ ...r, id: mine(r.id), noteId: fid(r.noteId), subtasks: r.subtasks.map((x) => ({ ...x, id: mine(x.id) })) }))
  const events = apply('events', local.events, ch.events, (r) => ({ ...r, id: mine(r.id) }))
  const reminders = apply('reminders', local.reminders, ch.reminders, (r) => ({ ...r, id: mine(r.id), taskId: fid(r.taskId), noteId: fid(r.noteId), eventId: fid(r.eventId) }))
  let notifications = apply('notifications', local.notifications, ch.notifications, (r) => r)
  if (notifications !== local.notifications) notifications = [...notifications].sort((a, b) => (a.firedAt < b.firedAt ? 1 : -1))
  let settings = local.settings
  if (ch.settings && (Object.keys(ch.settings) as (keyof Settings)[]).some((k) => local.settings[k] !== ch.settings![k])) { settings = { ...local.settings, ...ch.settings }; changed = true }
  let profile = local.profile
  if (ch.profile) {
    const p = { ...local.profile, name: ch.profile.name || local.profile.name, timezone: ch.profile.timezone || local.profile.timezone }
    if (!same(p, local.profile)) { profile = p; changed = true }
  }
  return changed ? { ...local, folders, notes, tasks, events, reminders, notifications, settings, profile } : local
}
