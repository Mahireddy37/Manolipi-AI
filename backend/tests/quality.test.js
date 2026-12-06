// Answer quality guarantees that do not depend on the model's wording: what the model is told about empty and failed lookups,
// the date windows it is given, and that a database failure is never presented as "you have no records".
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../src/auth.js'
import { looksLikeFollowUp } from '../src/chat.js'
import { fullSystem } from '../src/prompt.js'
import { addDays, todayIn } from '../src/time.js'
import { FakeDb, addUser, boot, newStore, uid } from './helpers.js'

const lastTurn = (t) => t.calls.at(-1).messages.at(-1).content
const today = () => todayIn('UTC')

describe('empty results are reported from verified lookups', () => {
  it('tells the model which lookups completed and found nothing, and the window used', async () => {
    const s = newStore(), u = addUser(s)
    const t = await boot({ store: s, llm: () => 'You have no tasks due today.' })
    try {
      const r = await t.chat(u.token, { message: 'what work do i have today?' })
      assert.equal(r.text, 'You have no tasks due today.')
      const turn = lastTurn(t)
      assert.match(turn, /Lookups the backend completed successfully/)
      assert.match(turn, /tasks: 0/)
      assert.match(turn, new RegExp(`Date window used for this question: ${today()} to ${today()} inclusive \\(today\\)`))
      assert.match(turn, /workspace currently has no notes, tasks, calendar events or reminders at all/)
    } finally { t.close() }
  })

  it('a workspace that has records does not claim to be empty when only this question matched nothing', async () => {
    const s = newStore(), u = addUser(s)
    s.tasks.push({ id: uid(), workspace_id: u.ws, title: 'Pay rent', status: 'backlog', priority: 'low', due_at: null, timezone: 'UTC', created_at: '2026-12-01T00:00:00Z' })
    const t = await boot({ store: s, llm: () => 'No Python notes.' })
    try {
      await t.chat(u.token, { message: 'find my python notes' })
      const turn = lastTurn(t)
      assert.match(turn, /notes: 0/)
      assert.doesNotMatch(turn, /no notes, tasks, calendar events or reminders at all/)
    } finally { t.close() }
  })

  it('the fixed system text no longer forces one stock sentence for every miss', () => {
    const sys = fullSystem()
    assert.doesNotMatch(sys, /respond with: '/)
    assert.match(sys, /never reuse one stock sentence/i)
    assert.match(sys, /FAILED/)
  })
})

describe('failed lookups are never reported as "nothing found"', () => {
  const failing = (name) => { const orig = FakeDb.prototype[name]; FakeDb.prototype[name] = async () => { throw new HttpError(503, 'db_unavailable', 'down') }; return () => { FakeDb.prototype[name] = orig } }

  it('when nothing can be read, the user gets an error and the model is never asked', async () => {
    const s = newStore(), u = addUser(s)
    const restore = ['tasksOpen', 'tasksOverdue', 'tasksDueBetween', 'tasksSearch', 'eventsBetween', 'eventsSearch', 'reminders', 'remindersSearch', 'searchNotes', 'recentNotes', 'noteBlocks'].map(failing)
    const t = await boot({ store: s, llm: () => 'You have no tasks.' })
    try {
      const r = await t.chat(u.token, { message: 'what are my pending tasks?' })
      assert.equal(r.error.code, 'workspace_unavailable')
      assert.match(r.error.message, /couldn't load your workspace data/)
      assert.equal(t.calls.length, 0, 'no answer is generated from missing data')
    } finally { restore.forEach((f) => f()); t.close() }
  })

  it('a partial failure is flagged to the model so it cannot claim the missing part is empty', async () => {
    const s = newStore(), u = addUser(s)
    s.notes.push({ id: uid(), workspace_id: u.ws, title: 'Budget notes', plain_text: 'Budget review on Monday', updated_at: '2026-12-01T00:00:00Z', ai_excluded: false })
    const restore = ['tasksOpen', 'tasksOverdue', 'tasksDueBetween', 'tasksSearch'].map(failing)
    const t = await boot({ store: s, llm: () => 'Your budget note mentions a Monday review.' })
    try {
      await t.chat(u.token, { message: 'what tasks do i have and what do my budget notes say' })
      const turn = lastTurn(t)
      assert.match(turn, /These lookups FAILED, so their results are unknown: tasks/)
      assert.doesNotMatch(turn, /Lookups the backend completed successfully[^\n]*tasks:/)
    } finally { restore.forEach((f) => f()); t.close() }
  })

  it('an expired session is reported as expired, not as an empty workspace', async () => {
    const s = newStore(), u = addUser(s)
    const orig = FakeDb.prototype.tasksOpen
    FakeDb.prototype.tasksOpen = async () => { throw new HttpError(401, 'unauthenticated', 'Your session has expired. Sign in again.') }
    const t = await boot({ store: s, llm: () => 'x' })
    try {
      const r = await t.chat(u.token, { message: 'what are my pending tasks?' })
      assert.equal(r.error.code, 'unauthenticated')
      assert.equal(t.calls.length, 0)
    } finally { FakeDb.prototype.tasksOpen = orig; t.close() }
  })
})

describe('date windows', () => {
  it('"next week" means the coming Monday to Sunday, not the next 7 days', async () => {
    const s = newStore(), u = addUser(s)
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    const since = days.indexOf(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(new Date()))
    const nextMon = addDays(today(), 7 - since)
    const mk = (title, date) => s.tasks.push({ id: uid(), workspace_id: u.ws, title, status: 'backlog', priority: 'medium', due_date: date, due_at: `${date}T10:00:00Z`, timezone: 'UTC', created_at: '2026-12-01T00:00:00Z' })
    mk('Alpha review', addDays(nextMon, 2))
    mk('Beta review', addDays(nextMon, -1)) // the Sunday before: this week
    mk('Gamma review', addDays(nextMon, 7)) // the week after
    const t = await boot({ store: s, llm: () => 'ok' })
    try {
      await t.chat(u.token, { message: 'what tasks do i have next week?' })
      const turn = lastTurn(t)
      assert.match(turn, new RegExp(`Date window used for this question: ${nextMon} to ${addDays(nextMon, 6)} inclusive \\(next week, Monday to Sunday\\)`))
      assert.match(turn, /Alpha review/)
      assert.doesNotMatch(turn, /Beta review|Gamma review/)
    } finally { t.close() }
  })
})

describe('follow-up detection', () => {
  it('short and pronoun-led messages are follow-ups; complete questions are not', () => {
    assert.equal(looksLikeFollowUp('and when is it?'), true)
    assert.equal(looksLikeFollowUp('what about tomorrow'), true)
    assert.equal(looksLikeFollowUp('those notes'), true)
    assert.equal(looksLikeFollowUp('list every task in the budget project with a high priority'), false)
    assert.equal(looksLikeFollowUp('show the deadlines for the website redesign milestones'), false)
  })
})
