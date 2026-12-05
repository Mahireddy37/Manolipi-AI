import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { subtractBusy, suggestSlots } from '../src/slots.js'

const T = (iso) => Date.parse(iso)
const now = T('2026-12-07T08:00:00Z') // Monday 08:00 UTC
const task = (title, due_at, priority = 'medium') => ({ id: title, title, due_at, priority, status: 'backlog' })

describe('free-slot suggester', () => {
  it('subtracts busy intervals and keeps the free remainder', () => {
    assert.deepEqual(subtractBusy([0, 100], [[20, 30], [60, 80]]), [[0, 20], [30, 60], [80, 100]])
    assert.deepEqual(subtractBusy([0, 100], [[0, 100]]), [])
    assert.deepEqual(subtractBusy([0, 100], [[-10, 5]]), [[5, 100]])
  })

  it('never suggests the past or time inside a calendar event; all-day events do not block', () => {
    const events = [
      { all_day: false, start_at: '2026-12-07T09:00:00Z', end_at: '2026-12-07T11:00:00Z' },
      { all_day: true, start_at: '2026-12-07T00:00:00Z', end_at: '2026-12-08T00:00:00Z' },
    ]
    const r = suggestSlots({ events, tasks: [], tz: 'UTC', nowMs: now, opts: { days: 1 } })
    assert.deepEqual(r.free, [{ date: '2026-12-07', from: '11:00', to: '18:00', minutes: 420 }])
    const late = suggestSlots({ events: [], tasks: [], tz: 'UTC', nowMs: T('2026-12-07T10:07:00Z'), opts: { days: 1 } })
    assert.equal(late.free[0].from, '10:15', 'rounded up to the next quarter hour, not in the past')
  })

  it('orders by deadline then priority, packs tasks without overlap, and respects deadlines', () => {
    const events = [{ all_day: false, start_at: '2026-12-07T09:00:00Z', end_at: '2026-12-07T11:00:00Z' }]
    const tasks = [
      task('Later', '2026-12-09T12:00:00Z', 'high'),
      task('Soon', '2026-12-07T14:00:00Z', 'low'),
      task('Too tight', '2026-12-07T11:30:00Z', 'high'), // cannot finish by 11:30 (earliest gap starts 11:00, needs 60 min)
      task('Overdue', '2026-12-06T10:00:00Z', 'medium'),
      { ...task('Done', null), status: 'completed' },
    ]
    const r = suggestSlots({ events, tasks, tz: 'UTC', nowMs: now, opts: { days: 2 } })
    const byTitle = Object.fromEntries(r.assignments.map((a) => [a.task.title, a]))
    assert.ok(!byTitle.Done, 'completed tasks are ignored')
    assert.equal(byTitle.Overdue.overdue, true)
    assert.equal(byTitle.Overdue.slot.startLabel, '11:00', 'the most urgent (overdue) task gets the earliest gap')
    assert.equal(byTitle['Too tight'].slot, null)
    assert.match(byTitle['Too tight'].reason, /before its deadline/)
    assert.equal(byTitle.Soon.slot.startLabel, '12:00')
    assert.equal(byTitle.Later.slot.startLabel, '13:00')
    const placed = r.assignments.filter((a) => a.slot).map((a) => a.slot).sort((a, b) => a.start - b.start)
    for (let i = 1; i < placed.length; i++) assert.ok(placed[i].start >= placed[i - 1].end, 'no two suggestions overlap')
  })

  it('reports no slot when the window is full', () => {
    const events = [{ all_day: false, start_at: '2026-12-07T09:00:00Z', end_at: '2026-12-07T18:00:00Z' }]
    const r = suggestSlots({ events, tasks: [task('A', null)], tz: 'UTC', nowMs: now, opts: { days: 1 } })
    assert.equal(r.free.length, 0)
    assert.equal(r.assignments[0].slot, null)
  })
})
