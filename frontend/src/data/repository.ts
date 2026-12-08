// Data access layer. Every write in the app goes through here. When the FastAPI backend arrives
// (DPR Ch.10) these functions become async HTTP calls with the same signatures and return shapes.
import { mutate, getState } from './store'
import { removeFromInbox, saveInbox, snoozeOnServer } from '../lib/inbox'
import { EMPTY_DOC, plainTextOf } from './editorDoc'
import { computeNextFire, nextOccurrenceMs } from './schedule'
import { descendantFolderIds, taskLink, noteLink } from './selectors'
import { wallClock, todayIn, addDays } from './time'
import type {
  AppNotification, CalendarEvent, EditorJSON, Folder, Note, Profile, Reminder,
  Settings, Task, TaskStatus, WorkspaceState,
} from './types'

const uid = () => crypto.randomUUID()
const iso = () => new Date().toISOString()

// ───────────────────────── Notes ─────────────────────────
export function createNote(input: { folderId?: string | null; title?: string; doc?: EditorJSON; tags?: string[] } = {}): Note {
  const doc = input.doc ?? EMPTY_DOC
  const t = iso()
  const note: Note = {
    id: uid(), folderId: input.folderId ?? null, title: input.title ?? '', contentJson: doc, plainText: plainTextOf(doc),
    tags: input.tags ?? [], favorite: false, pinned: false, aiExcluded: false, revision: 1, createdAt: t, updatedAt: t, archivedAt: null, deletedAt: null,
  }
  mutate((s) => ({ ...s, notes: [note, ...s.notes] }))
  return note
}

export type SaveResult = { ok: true; revision: number } | { ok: false; reason: 'conflict' | 'storage' | 'missing' }

/** Autosave. `expectedRevision` rejects stale writes (DPR: revision/ETag check) instead of overwriting silently. */
export function saveNoteContent(id: string, doc: EditorJSON, expectedRevision: number): SaveResult {
  const cur = getState().notes.find((n) => n.id === id)
  if (!cur) return { ok: false, reason: 'missing' }
  if (cur.revision !== expectedRevision) return { ok: false, reason: 'conflict' }
  const revision = cur.revision + 1
  const stored = mutate((s) => ({
    ...s,
    notes: s.notes.map((n) => (n.id === id ? { ...n, contentJson: doc, plainText: plainTextOf(doc), revision, updatedAt: iso() } : n)),
  }))
  return stored ? { ok: true, revision } : { ok: false, reason: 'storage' }
}

export function updateNoteMeta(id: string, patch: Partial<Pick<Note, 'title' | 'tags' | 'favorite' | 'pinned' | 'aiExcluded' | 'folderId'>>): void {
  mutate((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: iso() } : n)) }))
}

export function duplicateNote(id: string): Note | null {
  const src = getState().notes.find((n) => n.id === id)
  if (!src) return null
  const copy = createNote({ folderId: src.folderId, title: `${src.title} (copy)`, doc: structuredClone(src.contentJson), tags: [...src.tags] })
  return copy
}

export const archiveNote = (id: string) => mutate((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, archivedAt: iso() } : n)) }))
export const unarchiveNote = (id: string) => mutate((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, archivedAt: null } : n)) }))
export const trashNote = (id: string) => mutate((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, deletedAt: iso(), pinned: false } : n)) }))
export const restoreNote = (id: string) => mutate((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, deletedAt: null, archivedAt: null } : n)) }))

/** Permanent deletion: removes the note and clears links that pointed at it (tasks keep existing, unlinked). */
export function deleteNotesPermanently(ids: string[]): void {
  const set = new Set(ids)
  mutate((s) => ({
    ...s,
    notes: s.notes.filter((n) => !set.has(n.id)),
    tasks: s.tasks.map((t) => (t.noteId && set.has(t.noteId) ? { ...t, noteId: null, sourceBlockId: null } : t)),
    reminders: s.reminders.map((r) => (r.noteId && set.has(r.noteId) ? { ...r, noteId: null } : r)),
  }))
}

// ───────────────────────── Folders ─────────────────────────
export function createFolder(name: string, parentId: string | null): Folder {
  const f: Folder = { id: uid(), name: name.trim() || 'New folder', parentId, createdAt: iso() }
  mutate((s) => ({ ...s, folders: [...s.folders, f] }))
  return f
}
export const renameFolder = (id: string, name: string) =>
  mutate((s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, name: name.trim() || f.name } : f)) }))

/** Moves a folder; refuses moves that would create a cycle (DPR FR-04). */
export function moveFolder(id: string, parentId: string | null): { ok: boolean; error?: string } {
  const folders = getState().folders
  if (parentId && descendantFolderIds(folders, id).has(parentId)) return { ok: false, error: 'A folder cannot be moved into itself or one of its subfolders.' }
  mutate((s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, parentId } : f)) }))
  return { ok: true }
}

export function deleteFolder(id: string): void {
  mutate((s) => {
    const parent = s.folders.find((f) => f.id === id)?.parentId ?? null
    return {
      ...s,
      folders: s.folders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...f, parentId: parent } : f)),
      notes: s.notes.map((n) => (n.folderId === id ? { ...n, folderId: parent } : n)),
    }
  })
}

// ───────────────────────── Tasks ─────────────────────────
export type NewTask = Partial<Omit<Task, 'createdAt' | 'completedAt'>> & { title: string }

export function createTask(input: NewTask): Task {
  const s = getState()
  const task: Task = {
    id: input.id ?? uid(), title: input.title.trim() || 'Untitled task', description: input.description ?? '', status: input.status ?? 'backlog',
    priority: input.priority ?? 'medium', dueDate: input.dueDate ?? null, dueTime: input.dueDate ? input.dueTime ?? null : null,
    timezone: input.timezone ?? s.profile.timezone, subtasks: input.subtasks ?? [], tags: input.tags ?? [],
    noteId: input.noteId ?? null, sourceBlockId: input.sourceBlockId ?? null, sourceText: input.sourceText ?? null,
    createdAt: iso(), completedAt: input.status === 'completed' ? iso() : null,
  }
  mutate((st) => ({ ...st, tasks: [task, ...st.tasks] }))
  return task
}

export function updateTask(id: string, patch: Partial<Omit<Task, 'id' | 'createdAt'>>): void {
  mutate((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch, dueTime: (patch.dueDate ?? t.dueDate) ? (patch.dueTime !== undefined ? patch.dueTime : t.dueTime) : null } : t)) }))
}

export function deleteTask(id: string): void {
  mutate((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id), reminders: s.reminders.filter((r) => r.taskId !== id) }))
}

/** Count of reminders that were switched off by completing this task and can be restored on reopen. */
export function pausedReminderCount(taskId: string): number {
  return getState().reminders.filter((r) => r.taskId === taskId && r.disabledByTask).length
}

/**
 * Change workflow status. Completing disables the task's linked reminders (standalone alarms are untouched).
 * Reopening leaves them off unless `restoreReminders` is true — the UI asks the user first.
 */
export function setTaskStatus(id: string, status: TaskStatus, opts: { restoreReminders?: boolean } = {}): void {
  const nowMs = Date.now()
  mutate((s) => {
    const prev = s.tasks.find((t) => t.id === id)
    if (!prev) return s
    const tasks = s.tasks.map((t) => (t.id === id ? { ...t, status, completedAt: status === 'completed' ? iso() : null } : t))
    let reminders = s.reminders
    if (status === 'completed' && prev.status !== 'completed') {
      reminders = reminders.map((r) => (r.taskId === id && r.enabled ? { ...r, enabled: false, disabledByTask: true, version: r.version + 1 } : r))
    } else if (prev.status === 'completed' && status !== 'completed' && opts.restoreReminders) {
      reminders = reminders.map((r) =>
        r.taskId === id && r.disabledByTask ? { ...r, enabled: true, disabledByTask: false, version: r.version + 1, nextFireAt: computeNextFire(r, nowMs) } : r,
      )
    } else if (prev.status === 'completed' && status !== 'completed') {
      reminders = reminders.map((r) => (r.taskId === id && r.disabledByTask ? { ...r, disabledByTask: false } : r))
    }
    return { ...s, tasks, reminders }
  })
}

export function toggleSubtask(taskId: string, subId: string): void {
  mutate((s) => ({
    ...s,
    tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, subtasks: t.subtasks.map((x) => (x.id === subId ? { ...x, done: !x.done } : x)) } : t)),
  }))
}

// ───────────────────────── Events ─────────────────────────
export function saveEvent(input: Omit<CalendarEvent, 'id' | 'createdAt'> & { id?: string }): CalendarEvent {
  const existing = input.id ? getState().events.find((e) => e.id === input.id) : undefined
  const ev: CalendarEvent = { ...input, id: existing?.id ?? uid(), createdAt: existing?.createdAt ?? iso() }
  mutate((s) => ({ ...s, events: existing ? s.events.map((e) => (e.id === ev.id ? ev : e)) : [...s.events, ev] }))
  return ev
}
export const deleteEvent = (id: string) =>
  mutate((s) => ({ ...s, events: s.events.filter((e) => e.id !== id), reminders: s.reminders.filter((r) => r.eventId !== id) }))

// ───────────────────────── Reminders ─────────────────────────
export type ReminderInput = Omit<Reminder, 'id' | 'createdAt' | 'version' | 'nextFireAt' | 'firedOnce' | 'disabledByTask'> & { id?: string }

export function saveReminder(input: ReminderInput): Reminder {
  const nowMs = Date.now()
  const existing = input.id ? getState().reminders.find((r) => r.id === input.id) : undefined
  const base = { ...input, firedOnce: false, disabledByTask: false }
  const rem: Reminder = {
    ...base, id: existing?.id ?? input.id ?? uid(), createdAt: existing?.createdAt ?? iso(), version: (existing?.version ?? 0) + 1,
    nextFireAt: computeNextFire(base, nowMs),
  }
  mutate((s) => ({ ...s, reminders: existing ? s.reminders.map((r) => (r.id === rem.id ? rem : r)) : [...s.reminders, rem] }))
  return rem
}

export function setReminderEnabled(id: string, enabled: boolean): void {
  const nowMs = Date.now()
  mutate((s) => ({
    ...s,
    reminders: s.reminders.map((r) => (r.id === id ? { ...r, enabled, disabledByTask: false, version: r.version + 1, nextFireAt: enabled ? computeNextFire(r, nowMs) : r.nextFireAt } : r)),
  }))
}
export const deleteReminder = (id: string) => mutate((s) => ({ ...s, reminders: s.reminders.filter((r) => r.id !== id) }))

export function reminderLink(r: Reminder): string {
  if (r.taskId) return taskLink(r.taskId)
  if (r.noteId) return noteLink(r.noteId)
  if (r.eventId) return `/calendar?date=${r.scheduleLocal.slice(0, 10)}`
  return '/reminders'
}

// ───────────────────────── Notifications ─────────────────────────
function makeNotification(p: Partial<AppNotification> & Pick<AppNotification, 'title' | 'kind' | 'delivery'>): AppNotification {
  return {
    id: uid(), reminderId: null, occurrenceAt: null, snoozeParentId: null, body: '', link: null, firedAt: iso(), state: 'delivered',
    snoozeUntil: null, seenAt: null, ...p,
  }
}

/**
 * Client-side demo delivery. Runs only while the app is open — real background delivery (DPR Ch.05 worker,
 * outbox and FCM) is a later backend phase. Idempotent per (reminderId, occurrenceAt).
 */
export function processDueReminders(nowMs: number = Date.now()): AppNotification[] {
  const s = getState()
  const created: AppNotification[] = []
  const seen = new Set(s.notifications.filter((n) => n.reminderId && n.occurrenceAt && !n.snoozeParentId).map((n) => `${n.reminderId}|${n.occurrenceAt}`))
  const reminders = s.reminders.map((r) => {
    if (!r.enabled || !r.nextFireAt || Date.parse(r.nextFireAt) > nowMs) return r
    const key = `${r.id}|${r.nextFireAt}`
    if (!seen.has(key)) {
      created.push(
        makeNotification({
          kind: 'reminder', reminderId: r.id, occurrenceAt: r.nextFireAt, title: r.title, link: reminderLink(r),
          body: `Reminder due ${wallClock(r.nextFireAt, r.timezone).time} (${r.timezone})`,
          delivery: r.channel === 'browser_demo' ? 'simulated_browser' : 'simulated_in_app',
        }),
      )
    }
    const next = r.repeat === 'none' ? null : (nextOccurrenceMs(r, nowMs, false) as number | null)
    return { ...r, firedOnce: r.repeat === 'none' ? true : r.firedOnce, nextFireAt: next === null ? null : new Date(next).toISOString() }
  })
  const dueSnoozes = s.notifications.filter((n) => n.state === 'snoozed' && n.snoozeUntil && Date.parse(n.snoozeUntil) <= nowMs)
  for (const n of dueSnoozes) {
    created.push(makeNotification({ kind: n.kind, reminderId: n.reminderId, occurrenceAt: n.occurrenceAt, snoozeParentId: n.id, title: n.title, body: `Snoozed reminder · ${n.body}`, link: n.link, delivery: n.delivery }))
  }
  const changed = created.length > 0 || reminders.some((r, i) => r !== s.reminders[i])
  if (!changed) return []
  const dueIds = new Set(dueSnoozes.map((n) => n.id))
  mutate((st) => ({
    ...st,
    reminders,
    notifications: [...created, ...st.notifications.map((n) => (dueIds.has(n.id) ? { ...n, state: 'dismissed' as const } : n))],
  }))
  return created
}

export function sendTestNotification(): AppNotification {
  const n = makeNotification({ kind: 'test', title: 'Local test notification', body: 'Sent from Reminders. This is a simulated local test, not a scheduled delivery.', delivery: 'local_test', link: '/reminders' })
  mutate((s) => ({ ...s, notifications: [n, ...s.notifications] }))
  return n
}

// Server notifications (delivery 'server') are also saved to the database; local/demo ones live only in this browser.
const serverIds = (pred: (n: AppNotification) => boolean) => getState().notifications.filter((n) => n.delivery === 'server' && pred(n)).map((n) => n.id)

export const markNotificationSeen = (id: string) => {
  const ids = serverIds((n) => n.id === id && !n.seenAt)
  const at = iso()
  mutate((s) => ({ ...s, notifications: s.notifications.map((n) => (n.id === id && !n.seenAt ? { ...n, seenAt: at } : n)) }))
  saveInbox(ids, { seen_at: at })
}
export const markAllNotificationsSeen = () => {
  const ids = serverIds((n) => !n.seenAt)
  const at = iso()
  mutate((s) => ({ ...s, notifications: s.notifications.map((n) => (n.seenAt ? n : { ...n, seenAt: at })) }))
  saveInbox(ids, { seen_at: at })
}
export const dismissNotification = (id: string) => {
  const n0 = getState().notifications.find((n) => n.id === id)
  const at = iso()
  mutate((s) => ({ ...s, notifications: s.notifications.map((n) => (n.id === id ? { ...n, state: 'dismissed', seenAt: n.seenAt ?? at, snoozeUntil: null } : n)) }))
  if (n0?.delivery === 'server') saveInbox([id], { state: 'dismissed', dismissed_at: at, snooze_until: null, seen_at: n0.seenAt ?? at })
}
/** Snooze creates a linked one-off occurrence later; the reminder's base schedule is unchanged. */
export const snoozeNotification = (id: string, minutes: number) => {
  const n0 = getState().notifications.find((n) => n.id === id)
  mutate((s) => ({
    ...s,
    notifications: s.notifications.map((n) => (n.id === id ? { ...n, state: 'snoozed', seenAt: n.seenAt ?? iso(), snoozeUntil: new Date(Date.now() + minutes * 60000).toISOString() } : n)),
  }))
  if (n0?.delivery === 'server') snoozeOnServer(id, minutes)
}
export const clearDismissedNotifications = () => {
  const ids = serverIds((n) => n.state === 'dismissed')
  mutate((s) => ({ ...s, notifications: s.notifications.filter((n) => n.state !== 'dismissed') }))
  removeFromInbox(ids)
}

// ───────────────────────── Records created by the AI backend ─────────────────────────
/**
 * The assistant backend creates a confirmed task/reminder in the database. This adds the same record (same id) to the
 * browser workspace so the UI shows it and the next sync does not treat it as deleted. Idempotent on id.
 */
export function adoptCreatedRecord(kind: 'task' | 'reminder', row: Record<string, unknown>, localNoteId: (dbId: string) => string | null): string {
  const id = String(row.id)
  const s = getState()
  const noteId = row.note_id ? localNoteId(String(row.note_id)) : null
  if (kind === 'task') {
    if (s.tasks.some((t) => t.id === id)) return id
    createTask({
      id, title: String(row.title), description: String(row.description ?? ''), status: row.status as TaskStatus, priority: row.priority as Task['priority'],
      dueDate: (row.due_date as string | null) ?? null, dueTime: row.due_time ? String(row.due_time).slice(0, 5) : null, timezone: String(row.timezone ?? s.profile.timezone),
      noteId, sourceBlockId: noteId ? ((row.source_block_id as string | null) ?? null) : null,
    })
    return id
  }
  if (s.reminders.some((r) => r.id === id)) return id
  saveReminder({
    id, title: String(row.title), scheduleLocal: String(row.schedule_local).slice(0, 16), timezone: String(row.timezone), repeat: row.repeat as Reminder['repeat'],
    channel: 'in_app', enabled: true, taskId: null, noteId, eventId: null,
  })
  return id
}

// ───────────────────────── Profile, settings, data ─────────────────────────
export const updateProfile = (patch: Partial<Profile>) => mutate((s) => ({ ...s, profile: { ...s.profile, ...patch } }))
export const updateSettings = (patch: Partial<Settings>) => mutate((s) => ({ ...s, settings: { ...s.settings, ...patch } }))
// mutate() records every removed record as deleted, so the database copy is deleted too (the mirror only deletes tombstoned ids).
export const importWorkspace = (next: WorkspaceState) => { mutate(() => next) }
export function deleteAllWorkspaceData(): void {
  mutate((s) => ({ ...s, folders: [], notes: [], tasks: [], events: [], reminders: [], notifications: [], chat: [] }))
}

export function defaultReminderLocal(tz: string, minutesAhead = 60): string {
  const ms = Date.now() + minutesAhead * 60000
  const w = wallClock(ms, tz)
  return `${w.date}T${w.time}`
}
export function tomorrow(tz: string): string {
  return addDays(todayIn(tz), 1)
}
