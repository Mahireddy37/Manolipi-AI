// Migrations 005 (realtime broadcast) and 006 (real notifications) against the REAL schema in an isolated in-memory Postgres.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { bootDb, addAuthUser, asUser } from './pgHarness.js'
import { runPass, deliverNotification } from '../src/pushworker.js'

let db, alice, bob
const adapter = () => ({ query: (sql, p) => db.query(sql, p) })
const okSender = () => { const calls = []; return { calls, send: async (sub, payload) => { calls.push({ endpoint: sub.endpoint, payload }); return { status: 'ok' } } } }
const messages = async () => (await db.query('select topic, payload from realtime.messages order by id')).rows
const notes = async (ws, where = 'true', p = []) => (await db.query(`select * from public.notifications where workspace_id = $1 and ${where} order by delivered_at`, [ws, ...p])).rows

before(async () => {
  db = await bootDb()
  alice = await addAuthUser(db, 'alice@example.test')
  bob = await addAuthUser(db, 'bob@example.test')
})

// ───────────────────────── realtime ─────────────────────────
test('one minimal broadcast per statement and workspace, after commit only, with the writer\'s client id', async () => {
  await db.exec('delete from realtime.messages')
  await asUser(db, alice.id, async (q) => {
    await q("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-client-id': 'tab-1' })])
    await q("insert into public.tasks (workspace_id, title) values ($1, 'a'), ($1, 'b'), ($1, 'c')", [alice.workspaceId])
  })
  const m = await messages()
  assert.equal(m.length, 1)
  assert.equal(m[0].topic, `workspace:${alice.workspaceId}`)
  assert.deepEqual(Object.keys(m[0].payload).sort(), ['at', 'eid', 'ids', 'o', 'op', 't'])
  assert.equal(m[0].payload.t, 'tasks')
  assert.equal(m[0].payload.op, 'insert')
  assert.equal(m[0].payload.o, 'tab-1')
  assert.equal(m[0].payload.ids.length, 3)
  assert.doesNotMatch(JSON.stringify(m[0].payload), /"a"|"b"|"c"/, 'no record content in the event')

  await db.exec('delete from realtime.messages')
  await assert.rejects(asUser(db, alice.id, async (q) => {
    await q("insert into public.tasks (workspace_id, title) values ($1, 'rolled back')", [alice.workspaceId])
    throw new Error('abort')
  }))
  assert.equal((await messages()).length, 0, 'a rolled-back write produces no event')
})

test('updates, deletes, child tables and settings are broadcast to the right topic', async () => {
  const t = (await db.query("insert into public.tasks (workspace_id, title) values ($1, 'kids') returning id", [alice.workspaceId])).rows[0].id
  await db.exec('delete from realtime.messages')
  await db.query("insert into public.subtasks (workspace_id, task_id, title, position) values ($1, $2, 's', 0)", [alice.workspaceId, t])
  await db.query("update public.tasks set status = 'completed', completed_at = now() where id = $1", [t])
  await db.query('update public.user_settings set theme = $2 where user_id = $1', [alice.id, 'dark'])
  await db.query('delete from public.tasks where id = $1', [t])
  const m = await messages()
  const find = (tbl, op) => m.find((x) => x.payload.t === tbl && x.payload.op === op)
  assert.deepEqual(find('tasks', 'insert').payload.ids, [t], 'a subtask insert names its parent task')
  assert.deepEqual(find('tasks', 'update').payload.ids, [t])
  assert.equal(find('settings', 'update').topic, `user:${alice.id}`)
  assert.deepEqual(find('tasks', 'delete').payload.ids, [t])
})

test('only members can listen to a workspace channel, and only the owner to a user channel', async () => {
  const count = (uid, topic) => asUser(db, uid, async (q) => {
    await q("select set_config('realtime.topic', $1, true)", [topic])
    return (await q('select count(*)::int c from realtime.messages')).rows[0].c
  })
  assert.ok(await count(alice.id, `workspace:${alice.workspaceId}`) > 0)
  assert.equal(await count(bob.id, `workspace:${alice.workspaceId}`), 0)
  assert.ok(await count(alice.id, `user:${alice.id}`) > 0)
  assert.equal(await count(bob.id, `user:${alice.id}`), 0)
  const anon = await asUser(db, null, async (q) => {
    await q("select set_config('realtime.topic', $1, true)", [`workspace:${alice.workspaceId}`])
    return (await q('select count(*)::int c from realtime.messages')).rows[0].c
  })
  assert.equal(anon, 0)
  await assert.rejects(asUser(db, alice.id, (q) => q("insert into realtime.messages (topic, payload) values ('workspace:x', '{}')")), 'clients cannot send')
})

test('a write still succeeds when Realtime is unavailable', async () => {
  await db.exec('alter function realtime.send(jsonb, text, text, boolean) rename to send_off')
  try {
    const r = await db.query("insert into public.notes (workspace_id, title) values ($1, 'still saved') returning id", [alice.workspaceId])
    assert.ok(r.rows[0].id)
  } finally { await db.exec('alter function realtime.send_off(jsonb, text, text, boolean) rename to send') }
})

// ───────────────────────── reminders: server owns the schedule ─────────────────────────
test('a client upload with an unchanged schedule cannot move next_fire_at back (no double firing); a real edit can', async () => {
  const rid = (await db.query(
    "insert into public.reminders (workspace_id, title, schedule_local, timezone, repeat, next_fire_at) values ($1, 'r', '2026-06-01T09:00', 'UTC', 'daily', '2026-06-01T09:00Z') returning id",
    [alice.workspaceId])).rows[0].id
  await db.query("select public.advance_reminder($1, '2026-06-02T09:00Z')", [rid]) // the worker fired it
  await asUser(db, alice.id, (q) => q("update public.reminders set title = 'renamed', next_fire_at = '2026-06-01T09:00Z' where id = $1", [rid]))
  let r = (await db.query('select title, next_fire_at from public.reminders where id = $1', [rid])).rows[0]
  assert.equal(r.title, 'renamed')
  assert.equal(new Date(r.next_fire_at).toISOString(), '2026-06-02T09:00:00.000Z')
  await asUser(db, alice.id, (q) => q("update public.reminders set schedule_local = '2026-06-05T10:00', next_fire_at = '2026-06-05T10:00Z' where id = $1", [rid]))
  r = (await db.query('select next_fire_at from public.reminders where id = $1', [rid])).rows[0]
  assert.equal(new Date(r.next_fire_at).toISOString(), '2026-06-05T10:00:00.000Z')
})

// ───────────────────────── activity notifications ─────────────────────────
test('task due: fires at the due time in the task\'s own time zone, once', async () => {
  const u = await addAuthUser(db, 'tz@example.test')
  await db.query("insert into public.tasks (workspace_id, title, due_date, due_time, timezone) values ($1, 'Call bank', '2026-06-01', '14:30', 'Asia/Kolkata')", [u.workspaceId])
  const run = (iso) => db.query('select public.enqueue_activity_notifications($1)', [iso])
  await run('2026-06-01T08:59:00Z') // 14:29 IST
  assert.equal((await notes(u.workspaceId)).length, 0)
  await run('2026-06-01T09:00:30Z') // 14:30 IST
  await run('2026-06-01T09:05:00Z')
  const n = await notes(u.workspaceId)
  assert.equal(n.length, 1)
  assert.equal(n[0].category, 'task_due')
  assert.equal(n[0].body, 'Task due at 2:30 PM')
  assert.equal(n[0].push_state, 'pending')
})

test('date-only task: due today at 09:00 local, overdue the next morning, nothing once completed', async () => {
  const u = await addAuthUser(db, 'dl@example.test')
  const t = (await db.query("insert into public.tasks (workspace_id, title, due_date, timezone) values ($1, 'Report', '2026-06-01', 'America/New_York') returning id", [u.workspaceId])).rows[0].id
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T13:00:00Z']) // 09:00 EDT
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-02T13:00:00Z']) // next morning
  assert.deepEqual((await notes(u.workspaceId)).map((n) => [n.category, n.body]), [['task_due', 'Task due today'], ['task_overdue', 'Overdue since 1 Jun']])
  const t2 = (await db.query("insert into public.tasks (workspace_id, title, due_date, timezone, status, completed_at) values ($1, 'Done', '2026-06-01', 'UTC', 'completed', now()) returning id", [u.workspaceId])).rows[0].id
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-02T09:00:00Z'])
  assert.equal((await notes(u.workspaceId, "link_path like '%' || $2", [t2])).length, 0)
  assert.ok(t)
})

test('events: lead time from preferences, all-day at 09:00, preferences can turn categories off', async () => {
  const u = await addAuthUser(db, 'ev@example.test')
  await db.query('update public.user_settings set event_lead_minutes = 15 where user_id = $1', [u.id])
  await db.query("insert into public.calendar_events (workspace_id, title, all_day, start_date, start_time, end_date, end_time, timezone) values ($1, 'Standup', false, '2026-06-01', '10:00', '2026-06-01', '10:30', 'Europe/London')", [u.workspaceId])
  await db.query("insert into public.calendar_events (workspace_id, title, all_day, start_date, end_date, timezone) values ($1, 'Holiday', true, '2026-06-01', '2026-06-01', 'Europe/London')", [u.workspaceId])
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T08:00:00Z']) // 09:00 BST
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T08:45:00Z']) // 09:45 BST = 15 min before
  assert.deepEqual((await notes(u.workspaceId)).map((n) => n.body), ['Today (all day)', 'Starts in 15 min · 10:00 AM'])

  const off = await addAuthUser(db, 'off@example.test')
  await db.query('update public.user_settings set notify_task_due = false, notify_events = false, notify_overdue = false where user_id = $1', [off.id])
  await db.query("insert into public.tasks (workspace_id, title, due_date, due_time, timezone) values ($1, 'x', '2026-06-01', '10:00', 'UTC')", [off.workspaceId])
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T10:00:00Z'])
  assert.equal((await notes(off.workspaceId)).length, 0)
})

test('old items never flood a user: only moments inside the window are notified', async () => {
  const u = await addAuthUser(db, 'old@example.test')
  await db.query("insert into public.tasks (workspace_id, title, due_date, due_time, timezone) values ($1, 'old', '2026-06-01', '06:00', 'UTC')", [u.workspaceId])
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T10:00:00Z'])
  assert.equal((await notes(u.workspaceId)).length, 0)
})

test('rescheduling a task gives a new notification for the new time, never a duplicate for the same time', async () => {
  const u = await addAuthUser(db, 'move@example.test')
  const t = (await db.query("insert into public.tasks (workspace_id, title, due_date, due_time, timezone) values ($1, 'mv', '2026-06-01', '10:00', 'UTC') returning id", [u.workspaceId])).rows[0].id
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T10:00:00Z'])
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T10:01:00Z'])
  await db.query("update public.tasks set due_time = '11:00' where id = $1", [t])
  await db.query('select public.enqueue_activity_notifications($1)', ['2026-06-01T11:00:00Z'])
  assert.equal((await notes(u.workspaceId)).length, 2)
})

// ───────────────────────── delivery, receipts, test notification ─────────────────────────
test('push payload carries the receipt token; the device receipt (not push acceptance) marks it shown', async () => {
  const u = await addAuthUser(db, 'rcpt@example.test')
  await db.query("insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.example/rcpt', 'k', 'a')", [u.id])
  await db.query("insert into public.tasks (workspace_id, title, due_date, due_time, timezone) values ($1, 'Ping', '2026-06-01', '10:00', 'UTC')", [u.workspaceId])
  const s = okSender()
  await runPass({ db: adapter(), sender: s, now: Date.parse('2026-06-01T10:00:10Z'), receipt: { url: 'https://p.supabase.co/rest/v1/rpc/record_push_receipt', key: 'anon' } })
  const call = s.calls.find((c) => c.payload.title === 'Ping')
  assert.ok(call.payload.receipt.token)
  let n = (await notes(u.workspaceId))[0]
  assert.equal(n.push_state, 'accepted')
  assert.equal(n.device_receipt, null)
  await asUser(db, null, (q) => q('select public.record_push_receipt($1, $2)', [call.payload.receipt.token, 'app_open']))
  await asUser(db, null, (q) => q('select public.record_push_receipt($1, $2)', [call.payload.receipt.token, 'shown']))
  await asUser(db, null, (q) => q('select public.record_push_receipt($1, $2)', ['00000000-0000-4000-8000-000000000000', 'shown']))
  n = (await notes(u.workspaceId))[0]
  assert.equal(n.device_receipt, 'shown')
  assert.ok(n.device_receipt_at)
})

test('test notification: own workspace only, throttled, delivered immediately on request', async () => {
  const u = await addAuthUser(db, 'test@example.test')
  await db.query("insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.example/test', 'k', 'a')", [u.id])
  const id = await asUser(db, u.id, async (q) => (await q('select public.create_test_notification() as id')).rows[0].id)
  await assert.rejects(asUser(db, u.id, (q) => q('select public.create_test_notification()')), /wait/)
  await assert.rejects(asUser(db, null, (q) => q('select public.create_test_notification()')))
  const s = okSender()
  const r = await deliverNotification({ db: adapter(), sender: s, id })
  assert.equal(r.state, 'accepted')
  assert.deepEqual(s.calls.map((c) => c.endpoint), ['https://push.example/test'])
  assert.equal(await deliverNotification({ db: adapter(), sender: s, id }), null, 'never sent twice')
  const mine = await asUser(db, u.id, async (q) => (await q('select category from public.notifications')).rows)
  assert.deepEqual(mine, [{ category: 'test' }])
  const theirs = await asUser(db, bob.id, async (q) => (await q('select 1 from public.notifications where id = $1', [id])).rows)
  assert.equal(theirs.length, 0)
})

test('clients may mark notifications seen or dismissed but cannot create them or fake delivery', async () => {
  const n = (await notes(alice.workspaceId))[0] ?? (await db.query("insert into public.notifications (workspace_id, kind, category, title) values ($1, 'system', 'system', 'x') returning *", [alice.workspaceId])).rows[0]
  await asUser(db, alice.id, (q) => q("update public.notifications set seen_at = now(), state = 'dismissed', dismissed_at = now() where id = $1", [n.id]))
  await assert.rejects(asUser(db, alice.id, (q) => q("update public.notifications set device_receipt = 'shown' where id = $1", [n.id])))
  await assert.rejects(asUser(db, alice.id, (q) => q("update public.notifications set push_state = 'pending' where id = $1", [n.id])))
  await assert.rejects(asUser(db, alice.id, (q) => q("insert into public.notifications (workspace_id, kind, title) values ($1, 'system', 'spam')", [alice.workspaceId])))
  for (const fn of ['queue_due_occurrences(now(), interval \'1 day\', 1)', 'enqueue_activity_notifications(now(), interval \'1 minute\')']) {
    await assert.rejects(asUser(db, alice.id, (q) => q(`select public.${fn}`)), `client cannot run ${fn}`)
  }
})

test('migrations 005 and 006 are idempotent and additive', async () => {
  for (const f of ['005_realtime.sql', '006_notifications.sql']) {
    const sql = await readFile(new URL(`../../database/migrations/${f}`, import.meta.url), 'utf8')
    const before = (await db.query('select (select count(*)::int from public.notifications) n, (select count(*)::int from public.tasks) t')).rows[0]
    await db.exec(sql)
    await db.exec(sql)
    assert.deepEqual((await db.query('select (select count(*)::int from public.notifications) n, (select count(*)::int from public.tasks) t')).rows[0], before)
    assert.doesNotMatch(sql, /\b(drop table|delete from|alter column|drop column)\b|^\s*truncate\b/im, `${f}: no destructive statement`)
  }
})
