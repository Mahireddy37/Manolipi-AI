import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/emptyState'
import type { AppNotification, Note, Task, WorkspaceState } from '../data/types'
import { EventBatcher, parseEvent } from './realtime'
import { reconnectDelay } from './supabase'
import { applyRemote } from './workspaceMerge'

const U1 = '00000000-0000-4000-8000-000000000001'
const U2 = '00000000-0000-4000-8000-000000000002'
const dbOf = (id: string) => (/^[0-9a-f-]{36}$/.test(id) ? id : `db-${id}`)
const note = (id: string, o: Partial<Note> = {}): Note => ({ id, folderId: null, title: 't', contentJson: { type: 'doc' }, plainText: '', tags: [], favorite: false, pinned: false, aiExcluded: false, revision: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', archivedAt: null, deletedAt: null, ...o })
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: 'x', description: '', status: 'backlog', priority: 'medium', dueDate: null, dueTime: null, timezone: 'UTC', subtasks: [], tags: [], noteId: null, sourceBlockId: null, sourceText: null, createdAt: '2026-01-01T00:00:00Z', completedAt: null, ...o })
const notif = (id: string, firedAt: string, o: Partial<AppNotification> = {}): AppNotification => ({ id, kind: 'reminder', reminderId: null, occurrenceAt: null, snoozeParentId: null, title: 'n', body: '', link: null, firedAt, state: 'delivered', snoozeUntil: null, seenAt: null, delivery: 'server', ...o })
const none = () => false
const ev = (o: Record<string, unknown> = {}) => ({ t: 'tasks', op: 'UPDATE', ids: [U1], eid: 'e1', o: 'other', at: '2026-12-08T00:00:00Z', ...o })

describe('applyRemote', () => {
  it('adds and replaces records changed elsewhere', () => {
    const local: WorkspaceState = { ...createEmptyState(), tasks: [task(U1, { title: 'old' })] }
    const out = applyRemote(local, { tasks: [task(U1, { title: 'new' }), task(U2)] }, dbOf, none, new Set())
    expect(out.tasks.map((t) => t.title)).toEqual(['new', 'x'])
  })
  it('keeps a record this browser has not uploaded yet', () => {
    const local: WorkspaceState = { ...createEmptyState(), tasks: [task(U1, { title: 'unsaved edit' })] }
    const out = applyRemote(local, { tasks: [task(U1, { title: 'remote' })] }, dbOf, () => true, new Set())
    expect(out.tasks[0].title).toBe('unsaved edit')
  })
  it('returns the same state object when nothing differs (no re-render)', () => {
    const local: WorkspaceState = { ...createEmptyState(), tasks: [task(U1)] }
    expect(applyRemote(local, { tasks: [task(U1)] }, dbOf, none, new Set())).toBe(local)
  })
  it('removes deleted records, matching legacy local ids by their database id', () => {
    const local: WorkspaceState = { ...createEmptyState(), tasks: [task('legacy'), task(U1)] }
    const out = applyRemote(local, { deleted: { tasks: ['db-legacy'] } }, dbOf, none, new Set())
    expect(out.tasks.map((t) => t.id)).toEqual([U1])
  })
  it('keeps the local id when the database row arrives under its mapped id', () => {
    const local: WorkspaceState = { ...createEmptyState(), notes: [note('legacy', { title: 'a' })] }
    const out = applyRemote(local, { notes: [note('db-legacy', { title: 'b' })] }, dbOf, none, new Set())
    expect(out.notes).toHaveLength(1)
    expect(out.notes[0]).toMatchObject({ id: 'legacy', title: 'b' })
  })
  it('bumps the revision of a changed note so an open editor reloads it, but not of an unchanged one', () => {
    const local: WorkspaceState = { ...createEmptyState(), notes: [note(U1, { revision: 5 })] }
    expect(applyRemote(local, { notes: [note(U1, { title: 'edited', revision: 2 })] }, dbOf, none, new Set()).notes[0].revision).toBe(6)
    expect(applyRemote(local, { notes: [note(U1, { revision: 2 })] }, dbOf, none, new Set())).toBe(local)
  })
  it('marks applied records as coming from the server, so they are not uploaded back', () => {
    const seen = new Set<object>()
    const out = applyRemote(createEmptyState(), { tasks: [task(U1)] }, dbOf, none, seen)
    expect(seen.has(out.tasks[0])).toBe(true)
  })
  it('keeps notifications newest first', () => {
    const local: WorkspaceState = { ...createEmptyState(), notifications: [notif(U1, '2026-12-01T00:00:00Z')] }
    const out = applyRemote(local, { notifications: [notif(U2, '2026-12-08T00:00:00Z')] }, dbOf, none, new Set())
    expect(out.notifications.map((n) => n.id)).toEqual([U2, U1])
  })
  it('merges settings and profile changes', () => {
    const local = createEmptyState()
    const out = applyRemote(local, { settings: { ...local.settings, theme: 'dark' }, profile: { name: 'Asha', timezone: 'Asia/Kolkata' } }, dbOf, none, new Set())
    expect(out.settings.theme).toBe('dark')
    expect(out.profile).toMatchObject({ name: 'Asha', timezone: 'Asia/Kolkata' })
  })
})

describe('realtime events', () => {
  it('parses valid events and rejects unknown tables or malformed payloads', () => {
    expect(parseEvent(ev({ ids: [U1.toUpperCase(), 'not-a-uuid'] }))?.ids).toEqual([U1])
    expect(parseEvent(ev({ t: 'secrets' }))).toBeNull()
    expect(parseEvent({ t: 'tasks', ids: 'x', eid: 'e' })).toBeNull()
    expect(parseEvent(null)).toBeNull()
  })
  it('ignores its own writes and duplicate deliveries, and merges ids per table', () => {
    const b = new EventBatcher('me')
    expect(b.add(ev({ o: 'me' }))).toBe(false)
    expect(b.add(ev())).toBe(true)
    expect(b.add(ev())).toBe(false) // same event id again
    expect(b.add(ev({ eid: 'e2', ids: [U1, U2] }))).toBe(true)
    expect(b.add(ev({ eid: 'e3', t: 'notes', ids: [U2] }))).toBe(true)
    const got = b.take()
    expect(got.get('tasks')?.sort()).toEqual([U1, U2])
    expect(got.get('notes')).toEqual([U2])
    expect(b.size).toBe(0)
  })
})

describe('reconnect delay', () => {
  it('backs off exponentially with jitter, capped at 30 seconds', () => {
    expect(reconnectDelay(1, () => 0.5)).toBe(1000)
    expect(reconnectDelay(3, () => 0.5)).toBe(4000)
    expect(reconnectDelay(20, () => 0.5)).toBe(30000)
    expect(reconnectDelay(2, () => 0)).toBe(1400)
    expect(reconnectDelay(2, () => 1)).toBe(2600)
  })
})
