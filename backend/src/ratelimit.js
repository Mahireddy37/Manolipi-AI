// In-memory limiter: sliding window per key plus a daily cap and a per-user concurrency cap.
// Single-process by design (zero-cost deployment). Behind several instances, move the counters to Postgres/Redis.

export class RateLimiter {
  constructor({ perMinute, perDay, maxConcurrent, now = () => Date.now() }) {
    Object.assign(this, { perMinute, perDay, maxConcurrent, now })
    this.hits = new Map() // key -> number[] (ms timestamps, last 24h)
    this.active = new Map() // key -> in-flight count
  }

  /** Returns { ok:true, release() } or { ok:false, retryAfterSec, reason }. */
  acquire(key) {
    const t = this.now()
    const arr = (this.hits.get(key) ?? []).filter((x) => t - x < 86_400_000)
    const lastMin = arr.filter((x) => t - x < 60_000)
    if ((this.active.get(key) ?? 0) >= this.maxConcurrent) return { ok: false, reason: 'concurrency', retryAfterSec: 3 }
    if (lastMin.length >= this.perMinute) return { ok: false, reason: 'minute', retryAfterSec: Math.max(1, Math.ceil((60_000 - (t - lastMin[0])) / 1000)) }
    if (arr.length >= this.perDay) return { ok: false, reason: 'day', retryAfterSec: Math.max(1, Math.ceil((86_400_000 - (t - arr[0])) / 1000)) }
    arr.push(t)
    this.hits.set(key, arr)
    this.active.set(key, (this.active.get(key) ?? 0) + 1)
    let released = false
    return { ok: true, release: () => { if (!released) { released = true; this.active.set(key, Math.max(0, (this.active.get(key) ?? 1) - 1)) } } }
  }

  /** Cheap check without consuming a slot (used for the pre-auth per-IP limit). */
  hit(key, limit) {
    const t = this.now()
    const arr = (this.hits.get(key) ?? []).filter((x) => t - x < 60_000)
    if (arr.length >= limit) { this.hits.set(key, arr); return false }
    arr.push(t)
    this.hits.set(key, arr)
    return true
  }

  sweep() {
    const t = this.now()
    for (const [k, v] of this.hits) if (!v.some((x) => t - x < 86_400_000)) this.hits.delete(k)
  }
}
