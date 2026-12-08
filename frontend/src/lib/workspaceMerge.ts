// Pure helpers that combine the user's database rows with the browser copy. No browser APIs, so they are unit-testable.
// The database is the source of truth: a row that exists remotely replaces its local twin (notes: the newer edit wins),
// and rows that exist only locally are kept so the one-way mirror can still upload them. Nothing is deleted here.
import type { CalendarEvent, Folder, Note, Profile, Reminder, Settings, Task, WorkspaceState as AppState } from '../data/types'

/** Ids the old demo seed used for its fixture records (before the seed was removed). */
export const LEGACY_SEED = {
  folders: { 'folder-work': 'Work', 'folder-projects': 'Projects', 'folder-personal': 'Personal' } as Record<string, string>,
  notes: { 'note-welcome': 'Welcome to MindFlow AI', 'note-sprint': 'API sprint meeting', 'note-python': 'Python study plan' } as Record<string, string>,
  tasks: { 'task-seed-overdue': { title: 'Send weekly status update', status: 'backlog' }, 'task-seed-today': { title: 'Plan the week', status: 'in_progress' } } as Record<string, { title: string; status: string }>,
}

export interface Remote {
  folders: Folder[]; notes: Note[]; tasks: Task[]; events: CalendarEvent[]; reminders: Reminder[]
  profile: Partial<Profile>; settings: Settings | null
}

type Ent = { id: string }

export function mergeWorkspace(local: AppState, remote: Remote, dbOf: (localId: string) => string): AppState {
  const finalId = new Map<string, string>() // db id -> id used in the browser
  // a seed row that exists only in the database still maps back to its seed id, so it can be recognised below
  for (const id of [...Object.keys(LEGACY_SEED.folders), ...Object.keys(LEGACY_SEED.notes), ...Object.keys(LEGACY_SEED.tasks)]) finalId.set(dbOf(id), id)
  for (const list of [local.folders, local.notes, local.tasks, local.events, local.reminders] as Ent[][]) for (const x of list) finalId.set(dbOf(x.id), x.id)
  const fid = (db: string | null) => (db ? (finalId.get(db) ?? db) : null)
  const mine = (db: string) => finalId.get(db) ?? db

  const merge = <T extends Ent>(loc: T[], rem: T[], remap: (r: T) => T, pick: (l: T, r: T) => T = (_l, r) => r): T[] => {
    const remBy = new Map(rem.map((r) => [r.id, r]))
    const seen = new Set<string>()
    const out: T[] = []
    for (const l of loc) {
      const key = dbOf(l.id)
      seen.add(key)
      const r = remBy.get(key)
      out.push(r ? pick(l, remap(r)) : l)
    }
    for (const r of rem) if (!seen.has(r.id)) out.push(remap(r))
    return out
  }

  const folders = merge(local.folders, remote.folders, (r) => ({ ...r, id: mine(r.id), parentId: fid(r.parentId) }))
  // The mirror does not upload the browser's revision counter, so a row it wrote reads back as revision 1. Keep the higher
  // count: an edited note must never look untouched (removeUntouchedSeed would otherwise delete an edited demo note).
  const notes = merge(local.notes, remote.notes, (r) => ({ ...r, id: mine(r.id), folderId: fid(r.folderId) }), (l, r) => (l.updatedAt > r.updatedAt ? l : { ...r, revision: Math.max(l.revision, r.revision) }))
  const tasks = merge(local.tasks, remote.tasks, (r) => ({ ...r, id: mine(r.id), noteId: fid(r.noteId), subtasks: r.subtasks.map((s) => ({ ...s, id: mine(s.id) })) }))
  const events = merge(local.events, remote.events, (r) => ({ ...r, id: mine(r.id) }))
  const reminders = merge(local.reminders, remote.reminders, (r) => ({ ...r, id: mine(r.id), taskId: fid(r.taskId), noteId: fid(r.noteId), eventId: fid(r.eventId) }))

  return {
    ...local, folders, notes, tasks, events, reminders,
    profile: { ...local.profile, name: remote.profile.name || local.profile.name, timezone: remote.profile.timezone || local.profile.timezone },
    settings: remote.settings ?? local.settings,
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
