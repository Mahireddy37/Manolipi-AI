import { describe, expect, it, vi } from 'vitest'

const make = (init: Record<string, string> = {}): Storage => {
  const m = new Map(Object.entries(init))
  const st = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size },
  }
  // Object.keys(storage) must list the stored keys, as in a browser.
  return new Proxy(st, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: (_t, k) => (m.has(String(k)) ? { enumerable: true, configurable: true, value: m.get(String(k)) } : undefined) }) as unknown as Storage
}

async function boot(local: Record<string, string>, session: Record<string, string>) {
  const g = globalThis as unknown as Record<string, unknown>
  g.localStorage = make(local)
  g.sessionStorage = make(session)
  g.window = { setInterval: () => 0, addEventListener: () => {} }
  g.document = { addEventListener: () => {} }
  vi.resetModules()
  const mod = await import('./authStorage')
  return { mod, local: g.localStorage as Storage, session: g.sessionStorage as Storage }
}

const SB = 'sb-abc-auth-token'
const WORKSPACE = 'mindflow.workspace.v1:user-a'

const RECORD = 'mindflow.session.v1'
const ACTIVE = 'mindflow.workspace.active.v1'
const signedIn = { [SB]: '{"access_token":"x","expires_at":9999999999}', [RECORD]: '{"email":"a@b.c"}', [ACTIVE]: 'user-a', [WORKSPACE]: '{"tasks":[1]}' }

describe('persistent sign-in', () => {
  it('a new tab or a reopened browser finds the stored sign-in', async () => {
    const { local, mod } = await boot(signedIn, {})
    expect(local.getItem(SB)).toBe(signedIn[SB])
    expect(local.getItem(RECORD)).not.toBeNull()
    expect(mod.hasStoredAuth()).toBe(true)
    expect(mod.storedAuthExpired()).toBe(false)
  })

  it('drops a session record that has no tokens, and keeps workspace data', async () => {
    const { local } = await boot({ [RECORD]: signedIn[RECORD], [ACTIVE]: 'user-a', [WORKSPACE]: signedIn[WORKSPACE] }, {})
    expect(local.getItem(RECORD)).toBeNull()
    expect(local.getItem(ACTIVE)).toBeNull()
    expect(local.getItem(WORKSPACE)).toBe('{"tasks":[1]}')
  })

  it('knows when the access token has run out', async () => {
    const { mod } = await boot({ ...signedIn, [SB]: '{"access_token":"x","expires_at":1}' }, {})
    expect(mod.storedAuthExpired()).toBe(true)
  })

  it('moves the sign-in of a tab opened before the update, but not one left over from a closed browser', async () => {
    const old = { [SB]: '{"a":1}', [RECORD]: '{"email":"a@b.c"}', [ACTIVE]: 'user-a' }
    const live = await boot({}, { ...old, 'mindflow.tab.lastActive.v1': String(Date.now() - 3000) })
    expect(live.local.getItem(SB)).toBe('{"a":1}')
    expect(live.local.getItem(RECORD)).not.toBeNull()
    expect(live.session.length).toBe(0)
    const stale = await boot({}, { ...old, 'mindflow.tab.lastActive.v1': String(Date.now() - 10 * 60_000) })
    expect(stale.local.getItem(SB)).toBeNull()
    expect(stale.local.getItem(RECORD)).toBeNull()
    expect(stale.session.length).toBe(0)
  })

  it('after detaching, shared storage is clean at once and late writes never reach it', async () => {
    const { local, mod } = await boot(signedIn, {})
    mod.detachAuth()
    expect(local.getItem(SB)).toBeNull()
    expect(mod.authStorage.getItem(SB)).toBe(signedIn[SB]) // this tab can still revoke the session
    local.setItem(SB, 'signed in by another tab')
    mod.authStorage.setItem(SB, 'late refresh')
    mod.authStorage.removeItem(SB)
    expect(local.getItem(SB)).toBe('signed in by another tab')
    mod.attachAuth()
    expect(mod.authStorage.getItem(SB)).toBe('signed in by another tab')
  })
})
