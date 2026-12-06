import { beforeAll, describe, expect, it } from 'vitest'

const makeStorage = (m: Map<string, string>): Storage => ({
  getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, String(v)),
  removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size },
})
const g = globalThis as unknown as Record<string, unknown>
g.localStorage = makeStorage(new Map())
g.sessionStorage = makeStorage(new Map())

let store: typeof import('./store')
let repo: typeof import('./repository')
let sel: typeof import('./selectors')
let exp: typeof import('./exporters')
beforeAll(async () => {
  store = await import('./store'); repo = await import('./repository'); sel = await import('./selectors'); exp = await import('./exporters')
})

describe('new user experience', () => {
  it('a brand-new account sees an empty workspace and zero statistics', () => {
    store.switchWorkspaceOwner('new-user')
    const s = store.getState()
    expect([s.folders, s.notes, s.tasks, s.events, s.reminders, s.notifications, s.chat].map((l) => l.length)).toEqual([0, 0, 0, 0, 0, 0, 0])
    expect(sel.completionStats(s.tasks)).toEqual({ done: 0, total: 0, rate: null })
    expect(sel.allTags(s.notes)).toEqual([])
  })
})

describe('record lifecycle (create, read, update, delete)', () => {
  it('notes: create, edit metadata, trash, restore, delete permanently', () => {
    store.switchWorkspaceOwner('u-notes')
    const n = repo.createNote({ title: 'Plan', tags: ['work'] })
    expect(store.getState().notes).toHaveLength(1)
    repo.updateNoteMeta(n.id, { favorite: true, title: 'Plan v2' })
    expect(store.getState().notes[0]).toMatchObject({ title: 'Plan v2', favorite: true })
    repo.trashNote(n.id)
    expect(store.getState().notes[0].deletedAt).not.toBeNull()
    repo.restoreNote(n.id)
    expect(store.getState().notes[0].deletedAt).toBeNull()
    repo.deleteNotesPermanently([n.id])
    expect(store.getState().notes).toHaveLength(0)
  })
  it('folders: deleting a folder never loses its notes, and a folder cannot be its own parent', () => {
    store.switchWorkspaceOwner('u-folders')
    const parent = repo.createFolder('Work', null)
    const child = repo.createFolder('Projects', parent.id)
    const n = repo.createNote({ folderId: child.id })
    repo.deleteFolder(child.id)
    expect(store.getState().notes.find((x) => x.id === n.id)).toBeDefined()
    expect(store.getState().folders.map((f) => f.id)).toEqual([parent.id])
    expect(repo.moveFolder(parent.id, parent.id).ok).toBe(false)
  })
  it('tasks: status changes stamp completion, and statistics follow real records', () => {
    store.switchWorkspaceOwner('u-tasks')
    const a = repo.createTask({ title: 'A' })
    repo.createTask({ title: 'B' })
    repo.setTaskStatus(a.id, 'completed')
    expect(store.getState().tasks.find((t) => t.id === a.id)!.completedAt).not.toBeNull()
    expect(sel.completionStats(store.getState().tasks)).toEqual({ done: 1, total: 2, rate: 50 })
    repo.setTaskStatus(a.id, 'backlog')
    expect(store.getState().tasks.find((t) => t.id === a.id)!.completedAt).toBeNull()
    repo.deleteTask(a.id)
    expect(store.getState().tasks).toHaveLength(1)
  })
  it('events and reminders: deleting an event removes its reminders; completing a task pauses its reminders', () => {
    store.switchWorkspaceOwner('u-ev')
    const ev = repo.saveEvent({ title: 'Meet', description: '', allDay: false, startDate: '2030-01-01', startTime: '10:00', endDate: '2030-01-01', endTime: '11:00', timezone: 'UTC' })
    repo.saveReminder({ title: 'r', taskId: null, noteId: null, eventId: ev.id, scheduleLocal: '2030-01-01T09:00', timezone: 'UTC', repeat: 'none', channel: 'in_app', enabled: true })
    expect(store.getState().reminders).toHaveLength(1)
    repo.deleteEvent(ev.id)
    expect(store.getState().events).toHaveLength(0)
    expect(store.getState().reminders).toHaveLength(0)
    const t = repo.createTask({ title: 'T' })
    repo.saveReminder({ title: 'tr', taskId: t.id, noteId: null, eventId: null, scheduleLocal: '2030-01-01T09:00', timezone: 'UTC', repeat: 'daily', channel: 'in_app', enabled: true })
    repo.setTaskStatus(t.id, 'completed')
    expect(store.getState().reminders[0].enabled).toBe(false)
    expect(store.getState().reminders[0].disabledByTask).toBe(true)
  })
  it('reminders: every repeat rule computes a sensible next occurrence', () => {
    store.switchWorkspaceOwner('u-rem')
    for (const repeat of ['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const) {
      const r = repo.saveReminder({ title: repeat, taskId: null, noteId: null, eventId: null, scheduleLocal: '2020-01-06T09:00', timezone: 'UTC', repeat, channel: 'in_app', enabled: true })
      if (repeat !== 'none') expect(Date.parse(r.nextFireAt!)).toBeGreaterThan(Date.now())
    }
  })
  it('delete-all empties records but keeps settings', () => {
    store.switchWorkspaceOwner('u-wipe')
    repo.createTask({ title: 'x' }); repo.createNote({})
    repo.updateSettings({ theme: 'dark' })
    repo.deleteAllWorkspaceData()
    expect(store.getState().tasks).toHaveLength(0)
    expect(store.getState().notes).toHaveLength(0)
    expect(store.getState().settings.theme).toBe('dark')
  })
})

describe('persistence and import/export', () => {
  it('data survives a reload of the same account (read back from storage)', () => {
    store.switchWorkspaceOwner('u-persist')
    repo.createTask({ title: 'Persist me' })
    store.switchWorkspaceOwner(null)
    store.switchWorkspaceOwner('u-persist')
    expect(store.getState().tasks.map((t) => t.title)).toContain('Persist me')
  })
  it('export then import round-trips, and malformed files are rejected without side effects', () => {
    store.switchWorkspaceOwner('u-io')
    repo.createTask({ title: 'Round trip', tags: ['a'] })
    const ok = exp.validateImport(exp.workspaceToJson(store.getState()))
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.state.tasks[0].title).toBe('Round trip')
    for (const bad of ['', 'not json', '{}', '{"version":1}', '{"version":1,"notes":"x"}']) expect(exp.validateImport(bad).ok).toBe(false)
    expect(store.getState().tasks).toHaveLength(1)
  })
})
