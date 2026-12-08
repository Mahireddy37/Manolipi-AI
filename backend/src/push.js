// Push delivery inside the HTTP backend, used by two endpoints:
//   POST /api/push/tick              one worker pass (called every minute by a scheduler; protected by PUSH_WORKER_SECRET)
//   POST /api/notifications/test     the signed-in user's "Send test notification" (delivered at once)
// Needs DATABASE_URL (a privileged Postgres connection: the worker must see every user's due items) and the VAPID keys. Without
// them the endpoints answer 503 and the separate scheduled worker (scripts/push-worker.js) is the only sender.
// `web-push` and `pg` are loaded only when push is configured and first used.
import { deliverNotification, runPass } from './pushworker.js'

export function makePushService(cfg) {
  const p = cfg.push
  if (!p?.databaseUrl || !p.vapidPublicKey || !p.vapidPrivateKey || !p.vapidSubject) return null
  let parts = null
  const load = async () => {
    if (!parts) {
      const [{ default: pg }, { makePushSender }] = await Promise.all([import('pg'), import('./pushsender.js')])
      const pool = new pg.Pool({ connectionString: p.databaseUrl, ssl: { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 30_000 })
      pool.on('error', () => {}) // an idle connection dropped by the server: the next query reconnects
      parts = { pool, sender: makePushSender({ publicKey: p.vapidPublicKey, privateKey: p.vapidPrivateKey, subject: p.vapidSubject }) }
    }
    return parts
  }
  // Each pass and each delivery uses its own pooled connection, because the worker runs explicit transactions.
  const withDb = async (fn) => {
    const { pool, sender } = await load()
    const client = await pool.connect()
    try { return await fn({ query: (sql, params) => client.query(sql, params) }, sender) } finally { client.release() }
  }
  const receipt = cfg.supabaseUrl && cfg.anonKey ? { url: `${cfg.supabaseUrl}/rest/v1/rpc/record_push_receipt`, key: cfg.anonKey } : null
  let running = null
  return {
    workerSecret: p.workerSecret || '',
    /** One full pass. Concurrent calls share the pass already running. */
    tick() {
      running ??= withDb((db, sender) => runPass({ db, sender, receipt })).finally(() => { running = null })
      return running
    },
    deliver(id) { return withDb((db, sender) => deliverNotification({ db, sender, id, receipt })) },
  }
}
