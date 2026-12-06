// Web Push sender (VAPID). The only module that imports `web-push`; the HTTP API server never loads it.
import * as webpush from 'web-push'

export function makePushSender({ publicKey, privateKey, subject }) {
  webpush.setVapidDetails(subject, publicKey, privateKey)
  return {
    /** @returns {Promise<{status: 'ok'} | {status: 'gone', code: number} | {status: 'retry', code: number | string}>} */
    async send(sub, payload) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: 'high', timeout: 10_000 })
        return { status: 'ok' }
      } catch (e) {
        const code = e?.statusCode
        if (code === 404 || code === 410) return { status: 'gone', code } // the browser unsubscribed or the subscription expired
        return { status: 'retry', code: code ?? 'network' } // 429 / 5xx / network: try again later
      }
    },
  }
}
