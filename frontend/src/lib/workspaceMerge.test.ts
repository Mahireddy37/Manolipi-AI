import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/emptyState'
import type { Note, Task, WorkspaceState } from '../data/types'
import { mergeWorkspace, removeUntouchedSeed, type Remote } from './workspaceMerge'

const dbOf = (id: string) => (/^[0-9a-f-]{36}$/.test(id) ? id : `db-${id}`)
const U1 = '00000000-0000-4000-8000-000000000001'
const note = (id: string, o: Partial<Note> = {}): Note => ({ id, folderId: null, title: 't', contentJson: { type: 'doc' }, plainText: '', tags: [], favorite: false, pinned: false, aiExcluded: false, revision: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', archivedAt: null, deletedAt: null, ...o })
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: 'x', description: '', status: 'backlog', priority: 'medium', dueDate: null, dueTime: null, timezone: 'UTC', subtasks: [], tags: [], noteId: null, sourceBlockId: null, sourceText: null, createdAt: '2026-01-01T00:00:00Z', completedAt: null, ...o })
const emptyRemote = (): Remote => ({ folders: [], notes: [], tasks: [], events: [], reminders: [], profile: {}, settings: null })

describe('empty workspace', () => {
  it('has no records and zero-friendly defaults', () => {
    const s = createEmptyState()
    expect([s.folders, s.notes, s.tasks, s.events, s.reminders, s.notifications, s.chat].every((l) => l.length === 0)).toBe(true)
    expect(s.profile.name).toBe('')
  })
})

describe('mergeWorkspace', () => {
  it('loads database rows into an empty browser copy', () => {
    const out = mergeWorkspace(createEmptyState(), { ...emptyRemote(), notes: [note(U1, { title: 'from db' })] }, dbOf)
    expect(out.notes.map((n) => n.title)).toEqual(['from db'])
  })
  it('keeps local-only records and never drops anything', () => {
    const local: WorkspaceState = { ...createEmptyState(), tasks: [task('local-1')] }
    expect(mergeWorkspace(local, emptyRemote(), dbOf).tasks).toHaveLength(1)
  })
  it('newer local note edit wins, otherwise the database row wins', () => {
    const local: WorkspaceState = { ...createEmptyState(), notes: [note(U1, { title: 'local', updatedAt: '2026-02-01T00:00:00Z' })] }
    expect(mergeWorkspace(local, { ...emptyRemote(), notes: [note(U1, { title: 'db' })] }, dbOf).notes[0].title).toBe('local')
    const stale: WorkspaceState = { ...createEmptyState(), notes: [note(U1, { title: 'local' })] }
    expect(mergeWorkspace(stale, { ...emptyRemote(), notes: [note(U1, { title: 'db', updatedAt: '2026-03-01T00:00:00Z' })] }, dbOf).notes[0].title).toBe('db')
  })
})

describe('edited legacy fixtures survive a database round trip', () => {
  it("a newer database row keeps the browser copy's higher revision, so the edited demo note is not removed", () => {
    const local: WorkspaceState = { ...createEmptyState(), notes: [note('note-python', { title: 'Python study plan', revision: 4 })] }
    const remote = { ...emptyRemote(), notes: [note('db-note-python', { title: 'Python study plan', revision: 1, updatedAt: '2026-03-01T00:00:00Z' })] }
    const out = removeUntouchedSeed(mergeWorkspace(local, remote, dbOf))
    expect(out.notes.map((n) => [n.id, n.revision])).toEqual([['note-python', 4]])
  })
})

describe('removeUntouchedSeed', () => {
  it('removes only untouched legacy fixtures', () => {
    const s: WorkspaceState = { ...createEmptyState(), notes: [note('note-welcome', { title: 'Welcome to MindFlow AI' }), note('note-python', { title: 'Python study plan', revision: 3 }), note(U1, { title: 'mine' })], tasks: [task('task-seed-today', { title: 'Plan the week', status: 'in_progress' }), task('task-seed-overdue', { title: 'Send weekly status update', status: 'completed' })] }
    const out = removeUntouchedSeed(s)
    expect(out.notes.map((n) => n.id)).toEqual(['note-python', U1])
    expect(out.tasks.map((t) => t.id)).toEqual(['task-seed-overdue'])
  })
})

describe('a cached workspace that was used before the database answered', () => {
  const cache = (pending: Record<string, number> = {}) => ({ pending, dropMissing: true })
  const local: WorkspaceState = { ...createEmptyState(), tasks: [task(U1, { title: 'cached' })] }
  it('keeps an edit that has not been uploaded, and marks it for upload', () => {
    const fromDb = new Set<object>()
    const out = mergeWorkspace(local, { ...emptyRemote(), tasks: [task(U1, { title: 'from db' })] }, dbOf, fromDb, cache({ [U1]: 1 }))
    expect(out.tasks[0].title).toBe('cached')
    expect(fromDb.has(out.tasks[0])).toBe(false)
  })
  it('takes the database row when there is no such edit, and keeps identical records as the same object', () => {
    expect(mergeWorkspace(local, { ...emptyRemote(), tasks: [task(U1, { title: 'from db' })] }, dbOf, undefined, cache()).tasks[0].title).toBe('from db')
    const fromDb = new Set<object>()
    const out = mergeWorkspace(local, { ...emptyRemote(), tasks: [task(U1, { title: 'cached' })] }, dbOf, fromDb, cache())
    expect(out.tasks[0]).toBe(local.tasks[0])
    expect(fromDb.has(out.tasks[0])).toBe(true)
  })
  it('drops a record deleted elsewhere, but never one that was not uploaded or when the copy was never synced', () => {
    expect(mergeWorkspace(local, emptyRemote(), dbOf, undefined, cache()).tasks).toEqual([])
    expect(mergeWorkspace(local, emptyRemote(), dbOf, undefined, cache({ [U1]: 1 })).tasks).toHaveLength(1)
    expect(mergeWorkspace(local, emptyRemote(), dbOf).tasks).toHaveLength(1)
  })
  it('keeps only the settings the user changed meanwhile', () => {
    const base = createEmptyState()
    const mine: WorkspaceState = { ...base, settings: { ...base.settings, theme: 'dark', aiCloudConsent: false } }
    const out = mergeWorkspace(mine, { ...emptyRemote(), settings: { ...base.settings, theme: 'light', aiCloudConsent: true } }, dbOf, undefined, cache({ 'settings.theme': 1 }))
    expect(out.settings).toMatchObject({ theme: 'dark', aiCloudConsent: true })
  })
  it('raises a note\'s revision only when its text changed elsewhere (key order does not count)', () => {
    const cached: WorkspaceState = { ...createEmptyState(), notes: [note(U1, { revision: 3, contentJson: { type: 'doc', content: [] } })] }
    const read = (contentJson: object) => mergeWorkspace(cached, { ...emptyRemote(), notes: [note(U1, { contentJson: contentJson as never, updatedAt: '2030-01-01T00:00:00Z' })] }, dbOf, undefined, cache()).notes[0].revision
    expect(read({ content: [], type: 'doc' })).toBe(3)
    expect(read({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(4)
  })
})
