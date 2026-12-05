// Demo fixtures. Created once on first run (or via Settings → Reset demo data). No events are seeded
// so the dashboard shows its empty "Upcoming events" state until the user creates one.
import { docFromLines, plainTextOf } from './editorDoc'
import type { Folder, Note, Task, WorkspaceState } from './types'
import { addDays, browserTimezone, todayIn } from './time'

const now = () => new Date().toISOString()

function note(id: string, folderId: string | null, title: string, lines: string[], tags: string[], extra: Partial<Note> = {}): Note {
  const doc = docFromLines(lines, `${id}-`)
  const t = now()
  return {
    id, folderId, title, contentJson: doc, plainText: plainTextOf(doc), tags, favorite: false, pinned: false,
    aiExcluded: false, revision: 1, createdAt: t, updatedAt: t, archivedAt: null, deletedAt: null, ...extra,
  }
}

export function createSeedState(): WorkspaceState {
  const tz = browserTimezone()
  const today = todayIn(tz)
  const folders: Folder[] = [
    { id: 'folder-work', name: 'Work', parentId: null, createdAt: now() },
    { id: 'folder-projects', name: 'Projects', parentId: 'folder-work', createdAt: now() },
    { id: 'folder-personal', name: 'Personal', parentId: null, createdAt: now() },
  ]
  const notes: Note[] = [
    note('note-welcome', null, 'Welcome to MindFlow AI', [
      '# Welcome to MindFlow AI',
      'This is a demo workspace. Everything you write is saved in this browser only.',
      'Try turning a checklist item into a task with the "Create task" button in the editor toolbar:',
      '[ ] Explore the dashboard',
      '[ ] Create a linked task from this checklist',
      '[x] Open the workspace',
    ], ['welcome'], { pinned: true, favorite: true }),
    note('note-sprint', 'folder-projects', 'API sprint meeting', [
      '# API sprint meeting',
      'Discussed the validation layer and the SQL joins review.',
      'Fix API validation before Friday.',
      '## Action items',
      '[ ] Review SQL joins',
      '[ ] Submit API report',
      '[ ] Update the project README',
    ], ['meeting', 'api'], { favorite: true }),
    note('note-python', 'folder-personal', 'Python study plan', [
      '# Python study plan',
      'Study Python for two hours each week. Focus on generators, decorators and async IO.',
      '[ ] Finish the decorators chapter',
    ], ['study', 'python']),
  ]
  const base = { description: '', subtasks: [], tags: [], noteId: null, sourceBlockId: null, sourceText: null, timezone: tz, completedAt: null, createdAt: now() }
  const tasks: Task[] = [
    { ...base, id: 'task-seed-overdue', title: 'Send weekly status update', status: 'backlog', priority: 'high', dueDate: addDays(today, -1), dueTime: null, tags: ['work'] },
    { ...base, id: 'task-seed-today', title: 'Plan the week', status: 'in_progress', priority: 'medium', dueDate: today, dueTime: null },
  ]
  return {
    version: 1,
    folders, notes, tasks, events: [], reminders: [], notifications: [], chat: [],
    profile: { name: 'Demo User', email: 'demo@mindflow.local', timezone: tz },
    settings: { theme: 'system', largeText: false, highContrast: false, reduceMotion: false, aiEnabled: true, aiCloudConsent: false, aiMinimalContext: true },
  }
}
