// Background reminder delivery. One pass = (1) turn due reminder rules into occurrences and advance repeating reminders,
// (2) send each due occurrence to the owner's push subscriptions, with retry/back-off and duplicate prevention.
// It talks to Postgres with a privileged connection (it has to see every user's reminders) and is meant to run from a
// scheduler (GitHub Actions cron, a free worker host, or `--loop`). It never logs reminder titles or endpoints.
import { nextOccurrenceMs } from './recurrence.js'

export const MAX_ATTEMPTS = 5
export const STALE_MS = 24 * 3600_000 // a reminder this late is marked missed instead of alarming the user hours afterwards
const backoffMs = (attempt) => 60_000 * 2 ** (attempt - 1) // 1, 2, 4, 8 minutes

const linkFor = (r) => (r.task_id ? `/tasks/all?task=${r.task_id}` : r.note_id ? `/notes/${r.note_id}` : '/reminders')

/** @param {{ db: { query: Function }, sender: { send: Function }, now?: number }} deps */
export async function runPass({ db, sender, now = Date.now() }) {
  const stats = { materialized: 0, advanced: 0, sent: 0, retrying: 0, failed: 0, missed: 0, cancelled: 0, expiredSubscriptions: 0 }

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

  // 2. deliver
  const ids = (await db.query(
    `select id from public.reminder_occurrences
     where state in ('scheduled', 'retrying') and scheduled_at <= $1 and (next_attempt_at is null or next_attempt_at <= $1)
     order by scheduled_at limit 100`, [new Date(now).toISOString()])).rows.map((r) => r.id)
  for (const id of ids) {
    await db.query('begin')
    try {
      const o = (await db.query(
        `select occ.id, occ.workspace_id, occ.scheduled_at, occ.attempt_count, r.title, r.task_id, r.note_id, r.enabled
         from public.reminder_occurrences occ join public.reminders r on r.id = occ.reminder_id
         where occ.id = $1 and occ.state in ('scheduled', 'retrying') for update of occ skip locked`, [id])).rows[0]
      if (!o) { await db.query('commit'); continue } // another worker has it
      const finish = (state, error = null, extra = '') => db.query(`update public.reminder_occurrences set state = $2, last_error = $3, attempt_count = attempt_count + 1${extra} where id = $1`, [id, state, error])

      if (!o.enabled) { await finish('cancelled', 'reminder_disabled'); stats.cancelled++; await db.query('commit'); continue }
      if (now - Date.parse(o.scheduled_at) > STALE_MS) { await finish('missed', 'stale'); stats.missed++; await db.query('commit'); continue }

      const subs = (await db.query(
        `select ps.id, ps.endpoint, ps.p256dh, ps.auth from public.push_subscriptions ps
         join public.workspace_members wm on wm.user_id = ps.user_id where wm.workspace_id = $1`, [o.workspace_id])).rows
      if (!subs.length) { await finish('missed', 'no_push_subscription'); stats.missed++; await db.query('commit'); continue }

      const payload = { title: o.title, body: 'Reminder due', url: linkFor(o), tag: o.id }
      const results = []
      for (const s of subs) results.push([s, await sender.send(s, payload)])
      const ok = results.filter(([, r]) => r.status === 'ok')
      const gone = results.filter(([, r]) => r.status === 'gone')
      for (const [s] of gone) { await db.query('delete from public.push_subscriptions where id = $1', [s.id]); stats.expiredSubscriptions++ }
      for (const [s] of ok) await db.query('update public.push_subscriptions set last_success_at = now(), failure_count = 0 where id = $1', [s.id])

      if (ok.length) {
        await finish('provider_accepted')
        await db.query(
          `insert into public.notifications (workspace_id, occurrence_id, kind, channel, title, body, link_path, simulated, provider_ref)
           values ($1, $2, 'reminder', 'web_push', $3, 'Reminder due', $4, false, 'webpush') on conflict (occurrence_id, channel) where occurrence_id is not null do nothing`,
          [o.workspace_id, id, o.title, linkFor(o)])
        stats.sent++
      } else if (gone.length === results.length) {
        await finish('missed', 'subscription_expired'); stats.missed++
      } else {
        for (const [s, r] of results) if (r.status === 'retry') await db.query('update public.push_subscriptions set failure_count = failure_count + 1 where id = $1', [s.id])
        const attempt = o.attempt_count + 1
        const code = String(results.find(([, r]) => r.status === 'retry')?.[1].code ?? 'error').slice(0, 40)
        if (attempt >= MAX_ATTEMPTS) { await finish('failed', `gave_up_after_${attempt}:${code}`); stats.failed++ }
        else { await finish('retrying', `retry_${code}`, `, next_attempt_at = '${new Date(now + backoffMs(attempt)).toISOString()}'`); stats.retrying++ }
      }
      await db.query('commit')
    } catch (e) { await db.query('rollback').catch(() => {}); throw e }
  }
  return stats
}
