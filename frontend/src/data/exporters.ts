// Export (Markdown / JSON) and validated JSON import. Import never trusts file content: it is parsed with a schema first.
import { z } from 'zod'
import { docToMarkdown } from './editorDoc'
import type { Note, WorkspaceState } from './types'

export function download(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const safeName = (s: string) => s.replace(/[^\w\-. ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'note'

export function noteToMarkdown(n: Note): string {
  const front = n.tags.length ? `Tags: ${n.tags.map((t) => `#${t}`).join(' ')}\n\n` : ''
  return docToMarkdown(n.title, n.contentJson).replace(/^(# .*\n\n)/, `$1${front}`)
}

export function workspaceToMarkdown(s: WorkspaceState): string {
  return s.notes
    .filter((n) => !n.deletedAt)
    .map((n) => noteToMarkdown(n))
    .join('\n---\n\n')
}

export function workspaceToJson(s: WorkspaceState): string {
  return JSON.stringify({ app: 'mindflow-ai', exportedAt: new Date().toISOString(), ...s }, null, 2)
}

// ---- Import validation ----
const iso = z.string().min(1)
const priority = z.enum(['low', 'medium', 'high'])
const editorNode: z.ZodType<unknown> = z.lazy(() =>
  z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).optional(), content: z.array(editorNode).optional(), text: z.string().optional(), marks: z.array(z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).optional() })).optional() }),
)

const schema = z.object({
  version: z.literal(1),
  folders: z.array(z.object({ id: z.string(), name: z.string(), parentId: z.string().nullable(), createdAt: iso })),
  notes: z.array(
    z.object({
      id: z.string(), folderId: z.string().nullable(), title: z.string(), contentJson: editorNode, plainText: z.string(), tags: z.array(z.string()),
      favorite: z.boolean(), pinned: z.boolean(), aiExcluded: z.boolean(), revision: z.number(), createdAt: iso, updatedAt: iso,
      archivedAt: z.string().nullable(), deletedAt: z.string().nullable(),
    }),
  ),
  tasks: z.array(
    z.object({
      id: z.string(), title: z.string(), description: z.string(), status: z.enum(['backlog', 'in_progress', 'completed']), priority,
      dueDate: z.string().nullable(), dueTime: z.string().nullable(), timezone: z.string(),
      subtasks: z.array(z.object({ id: z.string(), title: z.string(), done: z.boolean() })), tags: z.array(z.string()),
      noteId: z.string().nullable(), sourceBlockId: z.string().nullable(), sourceText: z.string().nullable(), createdAt: iso, completedAt: z.string().nullable(),
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(), title: z.string(), description: z.string(), allDay: z.boolean(), startDate: z.string(), startTime: z.string().nullable(),
      endDate: z.string(), endTime: z.string().nullable(), timezone: z.string(), createdAt: iso,
    }),
  ),
  reminders: z.array(
    z.object({
      id: z.string(), title: z.string(), taskId: z.string().nullable(), noteId: z.string().nullable(), eventId: z.string().nullable(),
      scheduleLocal: z.string(), timezone: z.string(), repeat: z.enum(['none', 'daily', 'weekdays', 'weekly', 'monthly']),
      channel: z.enum(['in_app', 'browser_demo']), enabled: z.boolean(), disabledByTask: z.boolean(), firedOnce: z.boolean(),
      nextFireAt: z.string().nullable(), version: z.number(), createdAt: iso,
    }),
  ),
  notifications: z.array(z.any()).default([]),
  chat: z.array(z.any()).default([]),
  profile: z.object({ name: z.string(), email: z.string(), timezone: z.string() }),
  settings: z.object({
    theme: z.enum(['system', 'light', 'dark']), largeText: z.boolean(), highContrast: z.boolean(), reduceMotion: z.boolean(),
    aiEnabled: z.boolean(), aiCloudConsent: z.boolean(), aiMinimalContext: z.boolean(),
  }),
})

export type ImportResult = { ok: true; state: WorkspaceState; summary: string } | { ok: false; errors: string[] }

export function validateImport(text: string): ImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, errors: ['The file is not valid JSON.'] }
  }
  const r = schema.safeParse(raw)
  if (!r.success) {
    const errors = r.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    return { ok: false, errors }
  }
  const state = r.data as unknown as WorkspaceState
  // Cross-reference checks: links must point at records inside the file.
  const noteIds = new Set(state.notes.map((n) => n.id))
  const folderIds = new Set(state.folders.map((f) => f.id))
  const problems: string[] = []
  if (state.notes.some((n) => n.folderId && !folderIds.has(n.folderId))) problems.push('A note points at a folder that is not in the file.')
  if (state.tasks.some((t) => t.noteId && !noteIds.has(t.noteId))) problems.push('A task points at a note that is not in the file.')
  if (new Set(state.notes.map((n) => n.id)).size !== state.notes.length) problems.push('Duplicate note IDs found.')
  if (problems.length) return { ok: false, errors: problems }
  return {
    ok: true,
    state,
    summary: `${state.notes.length} notes, ${state.folders.length} folders, ${state.tasks.length} tasks, ${state.events.length} events, ${state.reminders.length} reminders`,
  }
}
