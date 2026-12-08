// Background notification worker. One pass:
//   1. turns due reminder rules into occurrences and advances repeating reminders (recurrence maths live in recurrence.js);
//   2. gives every due occurrence an inbox row in public.notifications (always, so history is complete even without push);
//   3. adds task-due, task-overdue and event-start notifications, per the users' preferences and each record's time zone;
//   4. sends Web Push for every notification still waiting for it, with retry/back-off and removal of expired subscriptions.
// "accepted" only means the push service took the message. Real device delivery is recorded separately, when the service
// worker on the device reports back with the notification's receipt token (public.record_push_receipt).
// It talks to Postgres with a privileged connection (it has to see every user's rows) and runs from a scheduler (the backend's
// /api/push/tick endpoint, GitHub Actions cron, or `npm run push:worker -- --loop`). It never logs titles or endpoints.
import { nextOccurrenceMs } from './recurrence.js'

export const MAX_ATTEMPTS = 5
export const STALE_MS = 24 * 3600_000 // a notification this late is not pushed (it stays in the inbox)
const backoffMs = (attempt) => 60_000 * 2 ** (attempt - 1) // 1, 2, 4, 8 minutes

/**
 * @param {{ db: { query: Function }, sender: { send: Function }, now?: number, receipt?: { url: string, key: string } | null }} deps
 */
export async function runPass({ db, sender, now = Date.now(), receipt = null }) {
  const stats = { materialized: 0, advanced: 0, queued: 0, activity: 0, sent: 0, retrying: 0, failed: 0, noSubscription: 0, expiredSubscriptions: 0 }
  const at = new Date(now).toISOString()

  // 1. materialise + advance (one transaction: a crash cannot lose a claimed reminder)
  await db.query('begin')
  try {
    const occ = (await db.query('select * from public.materialize_due_reminders(100)')).rows
    stats.materialized = occ.length
    for (const o of occ) {
      const r = (await db.query("select repeat, to_char(schedule_local, 'YYYY-MM-DD\"T\"HH24:MI') as sl, timezone from public.reminders where id = $1", [o.reminder_id])).rows[0]
      if (!r || r.repeat === 'none') continue
      const next = nextOccurrenceMs({ scheduleLocal: r.sl, timezone: r.timezone, repeat: r.repeat }, Math.max(now, Date.parse(o.scheduled_at)))
      await db.query('select public.advance_reminder($1, $2)', [o.reminder_id, next === null ? null : new Date(next).toISOString()])
      stats.advanced++
    }
    await db.query('commit')
  } catch (e) { await db.query('rollback').catch(() => {}); throw e }

  // 2 + 3. inbox rows (each function is idempotent and runs in its own statement)
  stats.queued = (await db.query('select public.queue_due_occurrences($1) as n', [at])).rows[0].n
  stats.activity = (await db.query('select public.enqueue_activity_notifications($1) as n', [at])).rows[0].n

  // 4. push
  const ids = (await db.query(
    `select id from public.notifications where push_state = 'pending' and (push_next_at is null or push_next_at <= $1)
     order by delivered_at limit 100`, [at])).rows.map((r) => r.id)
  for (const id of ids) {
    const r = await deliverNotification({ db, sender, id, now, receipt })
    if (!r) continue
    stats[{ accepted: 'sent', no_subscription: 'noSubscription', retrying: 'retrying', failed: 'failed' }[r.state]]++
    stats.expiredSubscriptions += r.expired
  }
  return stats
}

const OCC_STATE = { accepted: 'provider_accepted', no_subscription: 'missed', failed: 'failed', retrying: 'dispatching' }

/**
 * Sends one pending notification to every push subscription of its workspace's members. Safe to call concurrently with a
 * scheduled pass (row lock, SKIP LOCKED). Returns { state: 'accepted' | 'no_subscription' | 'retrying' | 'failed', expired: number of
 * subscriptions removed }, or null when the notification was not pending (already handled elsewhere).
 */
export async function deliverNotification({ db, sender, id, now = Date.now(), receipt = null }) {
  await db.query('begin')
  try {
    const n = (await db.query(
      `select id, workspace_id, occurrence_id, title, body, link_path, delivered_at, push_attempts, receipt_token
       from public.notifications where id = $1 and push_state = 'pending' for update skip locked`, [id])).rows[0]
    if (!n) { await db.query('commit'); return null }
    const set = async (state, error = null, extra = {}) => {
      await db.query(
        `update public.notifications set push_state = $2, push_error = $3, push_attempts = push_attempts + 1, push_next_at = $4, provider_ref = coalesce($5, provider_ref) where id = $1`,
        [id, state === 'retrying' ? 'pending' : state, error, extra.nextAt ?? null, extra.ref ?? null])
      if (n.occurrence_id) await db.query('update public.reminder_occurrences set state = $2, last_error = $3, attempt_count = attempt_count + 1, next_attempt_at = $4 where id = $1 and state <> \'acknowledged\'',
        [n.occurrence_id, OCC_STATE[state], error, extra.nextAt ?? null])
    }
    const done = async (state, expired = 0) => { await db.query('commit'); return { state, expired } }

    if (now - Date.parse(n.delivered_at) > STALE_MS) { await set('failed', 'stale'); return done('failed') }

    const subs = (await db.query(
      `select ps.id, ps.endpoint, ps.p256dh, ps.auth from public.push_subscriptions ps
       join public.workspace_members wm on wm.user_id = ps.user_id where wm.workspace_id = $1`, [n.workspace_id])).rows
    if (!subs.length) { await set('no_subscription', 'no_push_subscription'); return done('no_subscription') }

    const payload = {
      title: n.title, body: n.body, url: n.link_path || '/notifications', tag: n.id,
      ...(receipt ? { receipt: { url: receipt.url, key: receipt.key, token: n.receipt_token } } : {}),
    }
    const results = []
    for (const s of subs) results.push([s, await sender.send(s, payload)])
    const ok = results.filter(([, r]) => r.status === 'ok')
    const gone = results.filter(([, r]) => r.status === 'gone')
    for (const [s] of gone) await db.query('delete from public.push_subscriptions where id = $1', [s.id])
    for (const [s] of ok) await db.query('update public.push_subscriptions set last_success_at = now(), failure_count = 0 where id = $1', [s.id])

    if (ok.length) { await set('accepted', null, { ref: `webpush:${ok.length}` }); return done('accepted', gone.length) }
    if (gone.length === results.length) { await set('no_subscription', 'subscription_expired'); return done('no_subscription', gone.length) }
    for (const [s, r] of results) if (r.status === 'retry') await db.query('update public.push_subscriptions set failure_count = failure_count + 1 where id = $1', [s.id])
    const attempt = n.push_attempts + 1
    const code = String(results.find(([, r]) => r.status === 'retry')?.[1].code ?? 'error').slice(0, 40)
    if (attempt >= MAX_ATTEMPTS) { await set('failed', `gave_up_after_${attempt}:${code}`); return done('failed', gone.length) }
    await set('retrying', `retry_${code}`, { nextAt: new Date(now + backoffMs(attempt)).toISOString() })
    return done('retrying', gone.length)
  } catch (e) { await db.query('rollback').catch(() => {}); throw e }
}
