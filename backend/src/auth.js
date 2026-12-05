import { createHash } from 'node:crypto'

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message)
    Object.assign(this, { status, code, extra })
  }
}

const cache = new Map() // sha256(token) -> { user, exp }
const TTL_MS = 30_000

/**
 * Authenticates a request by asking Supabase Auth who owns the bearer token. The user id is ONLY ever taken from
 * this answer — never from the request body, query string or any frontend-provided context.
 */
export async function authenticate(req, cfg, fetchImpl = fetch) {
  const header = req.headers.authorization || ''
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header)
  if (!m) throw new HttpError(401, 'unauthenticated', 'Sign in to use the assistant.')
  const token = m[1]
  const key = createHash('sha256').update(token).digest('hex')
  const hit = cache.get(key)
  if (hit && hit.exp > Date.now()) return { token, user: hit.user }

  let res
  try {
    res = await fetchImpl(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new HttpError(503, 'auth_unavailable', 'Could not verify your session. Try again shortly.')
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(401, 'unauthenticated', 'Your session has expired. Sign in again.')
  if (!res.ok) throw new HttpError(503, 'auth_unavailable', 'Could not verify your session. Try again shortly.')
  const u = await res.json()
  if (!u?.id || !u.email_confirmed_at) throw new HttpError(401, 'unauthenticated', 'Confirm your email address first.')
  const user = { id: String(u.id), email: u.email }
  cache.set(key, { user, exp: Date.now() + TTL_MS })
  if (cache.size > 500) for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k)
  return { token, user }
}

export const _clearAuthCache = () => cache.clear()
