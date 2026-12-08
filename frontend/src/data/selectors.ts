// Pure read-side helpers shared by every feature (dashboard, tasks, calendar, search…).
import type { CalendarEvent, Folder, Note, Task, WorkspaceState } from './types'
import { addDays, todayIn, zonedToMs } from './time'

export function taskDueMs(t: Task): number | null {
  if (!t.dueDate) return null
  return t.dueTime ? zonedToMs(t.dueDate, t.dueTime, t.timezone) : zonedToMs(addDays(t.dueDate, 1), '00:00', t.timezone) - 1
}

/** Overdue is derived from the due time; it never overwrites the workflow status (DPR Ch.04). */
export function isOverdue(t: Task, nowMs: number = Date.now()): boolean {
  if (t.status === 'completed') return false
  const due = taskDueMs(t)
  return due !== null && due < nowMs
}

export function isDueOn(t: Task, date: string): boolean {
  return t.dueDate === date
}

export type TaskView = 'today' | 'upcoming' | 'overdue' | 'completed' | 'board' | 'all'

export function tasksForView(tasks: Task[], view: TaskView, tz: string, nowMs: number = Date.now()): Task[] {
  const today = todayIn(tz, nowMs)
  const open = tasks.filter((t) => t.status !== 'completed')
  const byDue = (a: Task, b: Task) => (taskDueMs(a) ?? Infinity) - (taskDueMs(b) ?? Infinity)
  switch (view) {
    case 'today':
      return open.filter((t) => t.dueDate === today).sort(byDue)
    case 'upcoming':
      return open.filter((t) => t.dueDate !== null && t.dueDate > today).sort(byDue)
    case 'overdue':
      return open.filter((t) => isOverdue(t, nowMs)).sort(byDue)
    case 'completed':
      return tasks.filter((t) => t.status === 'completed').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
    default:
      return [...tasks].sort(byDue)
  }
}

export function eventStartMs(e: CalendarEvent): number {
  return zonedToMs(e.startDate, e.allDay ? null : e.startTime, e.timezone)
}
export function eventEndMs(e: CalendarEvent): number {
  return e.allDay ? zonedToMs(addDays(e.endDate, 1), null, e.timezone) : zonedToMs(e.endDate, e.endTime, e.timezone)
}

export function liveNotes(s: WorkspaceState): Note[] {
  return s.notes.filter((n) => !n.deletedAt && !n.archivedAt)
}

export function folderPath(folders: Folder[], folderId: string | null): Folder[] {
  const out: Folder[] = []
  let cur = folderId
  const seen = new Set<string>()
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const f = folders.find((x) => x.id === cur)
    if (!f) break
    out.unshift(f)
    cur = f.parentId
  }
  return out
}

export function descendantFolderIds(folders: Folder[], id: string): Set<string> {
  const out = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const f of folders) {
      if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id)
        grew = true
      }
    }
  }
  return out
}

export function allTags(notes: Note[]): { tag: string; count: number }[] {
  const m = new Map<string, number>()
  for (const n of notes) for (const t of n.tags) m.set(t, (m.get(t) ?? 0) + 1)
  return [...m.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => a.tag.localeCompare(b.tag))
}

/** Completion rate with numerator/denominator, per DPR Ch.04 ("not applicable" for an empty cohort). */
export function completionStats(tasks: Task[]): { done: number; total: number; rate: number | null } {
  const total = tasks.length
  const done = tasks.filter((t) => t.status === 'completed').length
  return { done, total, rate: total === 0 ? null : Math.round((done / total) * 100) }
}

export function noteLink(noteId: string, blockId?: string | null, q?: string): string {
  const p = new URLSearchParams()
  if (blockId) p.set('block', blockId)
  if (q) p.set('q', q)
  const s = p.toString()
  return `/notes/${noteId}${s ? `?${s}` : ''}`
}
export function taskLink(taskId: string): string {
  return `/tasks/all?task=${taskId}`
}
/** The task a notification or reminder link points to, so it can be opened in place instead of navigating away. */
export function taskIdFromLink(link: string | null | undefined): string | null {
  return /^\/tasks\/all\?task=([^&#]+)/.exec(link ?? '')?.[1] ?? null
}
