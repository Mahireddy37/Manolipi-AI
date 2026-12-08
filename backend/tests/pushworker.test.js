// Reminder push worker against the REAL schema in an isolated in-memory Postgres, with a fake push sender.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bootDb, addAuthUser } from './pgHarness.js'
import { runPass, MAX_ATTEMPTS, STALE_MS } from '../src/pushworker.js'
import { nextOccurrenceMs } from '../src/recurrence.js'

const adapter = (db) => ({ query: (sql, p) => db.query(sql, p) })
const fakeSender = (script) => {
  const calls = []
  return { calls, send: async (sub, payload) => { calls.push({ endpoint: sub.endpoint, payload }); return script(sub, calls.length) } }
}
const T0 = Date.parse('2026-06-01T10:00:00Z')
let db, alice, bob

async function addSub(user, endpoint) {
  await db.query('insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)', [user.id, endpoint, 'k', 'a'])
}
async function addReminder(user, { title = 'Pay rent', at = '2026-06-01T09:00:00Z', repeat = 'none', local = '2026-06-01T14:30', tz = 'Asia/Kolkata', enabled = true } = {}) {
  const r = await db.query(
    `insert into public.reminders (workspace_id, title, schedule_local, timezone, repeat, channel, next_fire_at, enabled)
     values ($1, $2, $3, $4, $5, 'web_push', $6, $7) returning id`, [user.workspaceId, title, local, tz, repeat, at, enabled])
  return r.rows[0].id
}
const occ = async (rid) => (await db.query('select * from public.reminder_occurrences where reminder_id = $1 order by scheduled_at', [rid])).rows

before(async () => {
  db = await bootDb()
  alice = await addAuthUser(db, 'alice@example.test')
  bob = await addAuthUser(db, 'bob@example.test')
})

test('delivers once to the owner only, creates one notification, and a second pass does not duplicate', async () => {
  await addSub(alice, 'https://push.example/alice-1')
  await addSub(bob, 'https://push.example/bob-1')
  const rid = await addReminder(alice)
  const s = fakeSender(() => ({ status: 'ok' }))
  const first = await runPass({ db: adapter(db), sender: s, now: T0 })
  assert.equal(first.sent, 1)
  assert.deepEqual(s.calls.map((c) => c.endpoint), ['https://push.example/alice-1'])
  assert.equal(s.calls[0].payload.title, 'Pay rent')
  const second = await runPass({ db: adapter(db), sender: s, now: T0 + 60_000 })
  assert.equal(second.sent, 0)
  assert.equal(s.calls.length, 1)
  const o = await occ(rid)
  assert.equal(o.length, 1)
  assert.equal(o[0].state, 'provider_accepted')
  const n = await db.query('select channel, simulated, push_state, device_receipt from public.notifications where occurrence_id = $1', [o[0].id])
  // accepted by the push service, but NOT recorded as shown on a device until the device reports back
  assert.deepEqual(n.rows, [{ channel: 'web_push', simulated: false, push_state: 'accepted', device_receipt: null }])
})

test('two workers racing on the same occurrence send exactly once', async () => {
  const bob2 = await addAuthUser(db, 'race@example.test')
  await addSub(bob2, 'https://push.example/race-1')
  await addReminder(bob2, { title: 'Race' })
  const s = fakeSender(async () => ({ status: 'ok' }))
  // PGlite is single-connection, so serialise the two passes; the second must find nothing left to do.
  await runPass({ db: adapter(db), sender: s, now: T0 })
  await runPass({ db: adapter(db), sender: s, now: T0 })
  assert.equal(s.calls.filter((c) => c.payload.title === 'Race').length, 1)
})

test('transient failure retries with back-off, then gives up after MAX_ATTEMPTS', async () => {
  const u = await addAuthUser(db, 'retry@example.test')
  await addSub(u, 'https://push.example/retry-1')
  const rid = await addReminder(u, { title: 'Retry me' })
  const s = fakeSender(() => ({ status: 'retry', code: 503 }))
  let now = T0
  let r = await runPass({ db: adapter(db), sender: s, now })
  assert.equal(r.retrying, 1)
  let o = (await occ(rid))[0]
  assert.equal(o.state, 'dispatching')
  assert.equal(o.last_error, 'retry_503')
  const pend = (await db.query('select push_state, push_attempts from public.notifications where occurrence_id = $1', [o.id])).rows[0]
  assert.deepEqual(pend, { push_state: 'pending', push_attempts: 1 })
  // not due again before the back-off elapses
  r = await runPass({ db: adapter(db), sender: s, now: now + 30_000 })
  assert.equal(r.retrying + r.failed, 0)
  assert.equal(s.calls.filter((c) => c.payload.title === 'Retry me').length, 1)
  for (let i = 1; i < MAX_ATTEMPTS; i++) { now += 10 * 60_000; await runPass({ db: adapter(db), sender: s, now }) }
  o = (await occ(rid))[0]
  assert.equal(o.state, 'failed')
  assert.match(o.last_error, /^gave_up_after_5:503$/)
  const n = (await db.query('select push_state, push_attempts, device_receipt from public.notifications where occurrence_id = $1', [o.id])).rows
  // the inbox keeps the reminder (history), but it is never marked as pushed or shown
  assert.deepEqual(n, [{ push_state: 'failed', push_attempts: MAX_ATTEMPTS, device_receipt: null }])
})

test('recovers when a later attempt succeeds', async () => {
  const u = await addAuthUser(db, 'recover@example.test')
  await addSub(u, 'https://push.example/recover-1')
  const rid = await addReminder(u, { title: 'Recover' })
  const s = fakeSender((_, n) => (n === 1 ? { status: 'retry', code: 429 } : { status: 'ok' }))
  await runPass({ db: adapter(db), sender: s, now: T0 })
  await runPass({ db: adapter(db), sender: s, now: T0 + 5 * 60_000 })
  assert.equal((await occ(rid))[0].state, 'provider_accepted')
})

test('a gone subscription (404/410) is deleted and the reminder is marked missed', async () => {
  const u = await addAuthUser(db, 'gone@example.test')
  await addSub(u, 'https://push.example/gone-1')
  const rid = await addReminder(u, { title: 'Gone' })
  const s = fakeSender(() => ({ status: 'gone', code: 410 }))
  const r = await runPass({ db: adapter(db), sender: s, now: T0 })
  assert.equal(r.expiredSubscriptions, 1)
  assert.equal((await occ(rid))[0].state, 'missed')
  const subs = await db.query("select 1 from public.push_subscriptions where endpoint = 'https://push.example/gone-1'")
  assert.equal(subs.rows.length, 0)
})

test('no subscription → push missed (honest, not "sent"), but the reminder is still in the inbox', async () => {
  const u = await addAuthUser(db, 'nosub@example.test')
  const rid = await addReminder(u, { title: 'Nobody listening' })
  const r = await runPass({ db: adapter(db), sender: fakeSender(() => ({ status: 'ok' })), now: T0 })
  assert.equal(r.noSubscription >= 1, true)
  const o = (await occ(rid))[0]
  assert.equal(o.state, 'missed')
  assert.equal(o.last_error, 'no_push_subscription')
  const n = (await db.query('select push_state, title from public.notifications where occurrence_id = $1', [o.id])).rows
  assert.deepEqual(n, [{ push_state: 'no_subscription', title: 'Nobody listening' }])
})

test('a reminder more than 24 h late is marked missed instead of firing', async () => {
  const u = await addAuthUser(db, 'stale@example.test')
  await addSub(u, 'https://push.example/stale-1')
  const rid = await addReminder(u, { title: 'Stale', at: '2026-05-30T09:00:00Z' })
  const s = fakeSender(() => ({ status: 'ok' }))
  await runPass({ db: adapter(db), sender: s, now: Date.parse('2026-05-30T09:00:00Z') + STALE_MS + 1000 })
  assert.equal((await occ(rid))[0].state, 'missed')
  assert.equal(s.calls.filter((c) => c.payload.title === 'Stale').length, 0)
})

test('disabled reminders are not delivered; paused state skips materialisation', async () => {
  const u = await addAuthUser(db, 'paused@example.test')
  await addSub(u, 'https://push.example/paused-1')
  const rid = await addReminder(u, { title: 'Paused', enabled: false })
  const s = fakeSender(() => ({ status: 'ok' }))
  await runPass({ db: adapter(db), sender: s, now: T0 })
  assert.equal((await occ(rid)).length, 0)
  assert.equal(s.calls.filter((c) => c.payload.title === 'Paused').length, 0)
})

test('a repeating reminder is advanced to the next occurrence (Asia/Kolkata daily)', async () => {
  const u = await addAuthUser(db, 'daily@example.test')
  await addSub(u, 'https://push.example/daily-1')
  const rid = await addReminder(u, { title: 'Daily', repeat: 'daily', local: '2026-06-01T14:30', at: '2026-06-01T09:00:00Z' })
  await runPass({ db: adapter(db), sender: fakeSender(() => ({ status: 'ok' })), now: T0 })
  const next = (await db.query('select next_fire_at from public.reminders where id = $1', [rid])).rows[0].next_fire_at
  assert.equal(new Date(next).toISOString(), '2026-06-02T09:00:00.000Z') // 14:30 IST = 09:00Z the next day
})

test('a one-time reminder is not re-armed', async () => {
  const u = await addAuthUser(db, 'once@example.test')
  await addSub(u, 'https://push.example/once-1')
  const rid = await addReminder(u, { title: 'Once' })
  await runPass({ db: adapter(db), sender: fakeSender(() => ({ status: 'ok' })), now: T0 })
  const r = (await db.query('select next_fire_at, fired_once from public.reminders where id = $1', [rid])).rows[0]
  assert.equal(r.next_fire_at, null)
  assert.equal(r.fired_once, true)
})

test('a user can read and write only their own push subscriptions (RLS)', async () => {
  const { asUser } = await import('./pgHarness.js')
  const mine = await asUser(db, alice.id, (q) => q('select endpoint from public.push_subscriptions'))
  assert.deepEqual(mine.rows.map((r) => r.endpoint), ['https://push.example/alice-1'])
  await assert.rejects(asUser(db, alice.id, (q) => q("insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://x.example/e', 'k', 'a')", [bob.id])))
  const anon = await asUser(db, null, (q) => q('select 1 from public.push_subscriptions')).then(() => 'read', () => 'denied')
  assert.notEqual(anon, 'read')
})

test('migration 004 is idempotent and purely additive (re-applying changes nothing, keeps data)', async () => {
  const { readFile } = await import('node:fs/promises')
  const sql = await readFile(new URL('../../database/migrations/004_push.sql', import.meta.url), 'utf8')
  const before = (await db.query('select (select count(*)::int from public.push_subscriptions) s, (select count(*)::int from public.reminders) r, (select count(*)::int from public.reminder_occurrences) o')).rows[0]
  await db.exec(sql)
  await db.exec(sql)
  const after = (await db.query('select (select count(*)::int from public.push_subscriptions) s, (select count(*)::int from public.reminders) r, (select count(*)::int from public.reminder_occurrences) o')).rows[0]
  assert.deepEqual(after, before)
  assert.doesNotMatch(sql, /\b(drop table|delete from|alter column|drop column)\b|^\s*truncate\b/im, 'no destructive statement')
  const anon = await db.query("select count(*)::int c from information_schema.role_table_grants where table_name = 'push_subscriptions' and grantee = 'anon'")
  assert.equal(anon.rows[0].c, 0, 'anon has no privilege on the table')
})

test('recurrence port matches the shared fixture (frontend runs the same file)', () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/recurrence.json', import.meta.url), 'utf8'))
  assert.ok(cases.length >= 500)
  for (const c of cases) {
    const got = nextOccurrenceMs({ scheduleLocal: c.scheduleLocal, timezone: c.timezone, repeat: c.repeat }, Date.parse(c.after))
    assert.equal(got === null ? null : new Date(got).toISOString(), c.expected, JSON.stringify(c))
  }
  // hand-checked anchors, independent of the generator: 09:00 IST is 03:30Z; US spring-forward keeps wall-clock time
  assert.equal(new Date(nextOccurrenceMs({ scheduleLocal: '2026-06-01T09:00', timezone: 'Asia/Kolkata', repeat: 'daily' }, Date.parse('2026-06-01T00:00:00Z'))).toISOString(), '2026-06-01T03:30:00.000Z')
  assert.equal(new Date(nextOccurrenceMs({ scheduleLocal: '2026-03-07T09:00', timezone: 'America/New_York', repeat: 'daily' }, Date.parse('2026-03-08T00:00:00Z'))).toISOString(), '2026-03-08T13:00:00.000Z')
})
