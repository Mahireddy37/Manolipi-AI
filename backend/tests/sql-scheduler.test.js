// Migration 007: the notification cycle runs inside Postgres (no backend, no browser), on the REAL schema in an isolated Postgres.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bootDb, addAuthUser, asUser } from './pgHarness.js'

let db, alice, bob
const iso = (ms) => new Date(ms).toISOString()
const cycle = async (now) => (await db.query('select public.run_notification_cycle($1) as r', [iso(now)])).rows[0].r
const inbox = async (ws) => (await db.query('select title, category, push_state, source_key from public.notifications where workspace_id = $1 order by delivered_at, title', [ws])).rows
const addReminder = async (u, title, scheduleLocal, repeat = 'none', tz = 'Asia/Kolkata', extra = '') =>
  (await db.query(`insert into public.reminders (workspace_id, title, schedule_local, timezone, repeat ${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, $2, $3, $4, $5 ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [u.workspaceId, title, scheduleLocal, tz, repeat])).rows[0].id

before(async () => {
  db = await bootDb()
  alice = await addAuthUser(db, 'alice@example.test')
  bob = await addAuthUser(db, 'bob@example.test')
})

test('the SQL recurrence gives exactly the same instants as the JavaScript one on the shared fixture', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/recurrence.json', import.meta.url), 'utf8'))
  assert.ok(cases.length >= 500)
  const bad = []
  for (const c of cases) {
    const r = (await db.query('select public.next_reminder_occurrence($1::timestamp, $2, $3::public.repeat_rule, $4::timestamptz) as n', [c.scheduleLocal.replace('T', ' '), c.timezone, c.repeat, c.after])).rows[0].n
    const got = r === null ? null : new Date(r).toISOString()
    if (got !== c.expected) bad.push({ c, got })
  }
  assert.deepEqual(bad.slice(0, 3), [], `${bad.length} of ${cases.length} cases differ`)
})

test('a one-time reminder creates one in-app notification at its time, and running the cycle again changes nothing', async () => {
  const rid = await addReminder(alice, 'Pay rent', '2026-06-01T09:00') // 03:30Z
  assert.deepEqual(await cycle(Date.parse('2026-06-01T03:29:00Z')), { reminders: 0, queued: 0, activity: 0, no_device: 0 }, 'not due yet')
  const r1 = await cycle(Date.parse('2026-06-01T03:31:00Z'))
  assert.equal(r1.reminders, 1)
  assert.equal(r1.queued, 1)
  const rows = await inbox(alice.workspaceId)
  assert.deepEqual(rows.map((x) => [x.title, x.category]), [['Pay rent', 'reminder']])
  assert.equal(rows[0].push_state, 'no_subscription', 'no device registered: said so, not left on "sending"')
  const after = (await db.query('select next_fire_at, fired_once from public.reminders where id = $1', [rid])).rows[0]
  assert.equal(after.next_fire_at, null)
  assert.equal(after.fired_once, true)
  assert.deepEqual(await cycle(Date.parse('2026-06-01T03:32:00Z')), { reminders: 0, queued: 0, activity: 0, no_device: 0 })
  assert.equal((await inbox(alice.workspaceId)).length, 1)
})

test('a daily reminder fires every day and its next time moves forward; a long outage does not replay every missed day', async () => {
  const rid = await addReminder(bob, 'Stretch', '2026-06-10T07:00', 'daily') // 01:30Z
  await cycle(Date.parse('2026-06-10T01:31:00Z'))
  assert.equal(iso((await db.query('select next_fire_at from public.reminders where id = $1', [rid])).rows[0].next_fire_at), '2026-06-11T01:30:00.000Z')
  // the server was down for four days
  await cycle(Date.parse('2026-06-15T05:00:00Z'))
  const next = iso((await db.query('select next_fire_at from public.reminders where id = $1', [rid])).rows[0].next_fire_at)
  assert.equal(next, '2026-06-16T01:30:00.000Z')
  const occ = (await db.query('select state from public.reminder_occurrences where reminder_id = $1 order by scheduled_at', [rid])).rows.map((x) => x.state)
  assert.equal(occ.length, 2, 'the day-1 and the (late) day-2 occurrence only')
  assert.equal(occ[1], 'missed', 'more than 24 hours late is marked missed, not announced')
})

test('disabled reminders do not fire and a rescheduled reminder fires at its new time only', async () => {
  const rid = await addReminder(alice, 'Call mum', '2026-07-01T10:00')
  await db.query('update public.reminders set enabled = false where id = $1', [rid])
  await cycle(Date.parse('2026-07-01T06:00:00Z'))
  assert.equal((await inbox(alice.workspaceId)).filter((x) => x.title === 'Call mum').length, 0)
  await db.query("update public.reminders set enabled = true, schedule_local = '2026-07-02 10:00', next_fire_at = '2026-07-02T04:30:00Z' where id = $1", [rid])
  await cycle(Date.parse('2026-07-01T06:10:00Z'))
  assert.equal((await inbox(alice.workspaceId)).filter((x) => x.title === 'Call mum').length, 0, 'not at the old time')
  await cycle(Date.parse('2026-07-02T04:31:00Z'))
  assert.equal((await inbox(alice.workspaceId)).filter((x) => x.title === 'Call mum').length, 1)
})

test('an overlapping second scheduler cannot create a duplicate', async () => {
  await addReminder(bob, 'Once only', '2026-08-01T09:00')
  const now = Date.parse('2026-08-01T03:31:00Z')
  await Promise.all([cycle(now), cycle(now)])
  assert.equal((await inbox(bob.workspaceId)).filter((x) => x.title === 'Once only').length, 1)
})

test('with a registered device the notification stays pending for the push worker', async () => {
  await db.query("insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.example.test/a', 'k', 'a')", [alice.id])
  await addReminder(alice, 'Has a device', '2026-09-01T09:00')
  await cycle(Date.parse('2026-09-01T03:31:00Z'))
  assert.equal((await inbox(alice.workspaceId)).find((x) => x.title === 'Has a device').push_state, 'pending')
})

test('browser users cannot call the scheduler functions', async () => {
  await assert.rejects(asUser(db, alice.id, (q) => q('select public.run_notification_cycle()')), /permission denied/)
  await assert.rejects(asUser(db, alice.id, (q) => q('select public.process_due_reminders()')), /permission denied/)
})
