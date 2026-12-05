import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  await import('./tabSession')
  return { local: g.localStorage as Storage, session: g.sessionStorage as Storage }
}

const SB = 'sb-abc-auth-token'
const WORKSPACE = 'mindflow.workspace.v1:user-a'

describe('tab-scoped sign-in', () => {
  beforeEach(() => vi.useRealTimers())

  it('removes sign-in records an older version left in persistent storage, and keeps workspace data', async () => {
    const { local } = await boot({ [SB]: '{"access_token":"x"}', 'mindflow.session.v1': '{"email":"a@b.c"}', 'mindflow.workspace.active.v1': 'user-a', [WORKSPACE]: '{"tasks":[1]}' }, {})
    expect(local.getItem(SB)).toBeNull()
    expect(local.getItem('mindflow.session.v1')).toBeNull()
    expect(local.getItem('mindflow.workspace.active.v1')).toBeNull()
    expect(local.getItem(WORKSPACE)).toBe('{"tasks":[1]}') // user data is never touched
  })

  it('keeps the session on a refresh (fresh heartbeat)', async () => {
    const { session } = await boot({}, { [SB]: '{"a":1}', 'mindflow.session.v1': '{"email":"a@b.c"}', 'mindflow.tab.lastActive.v1': String(Date.now() - 3000) })
    expect(session.getItem(SB)).toBe('{"a":1}')
    expect(session.getItem('mindflow.session.v1')).not.toBeNull()
  })

  it('signs out a restored tab whose heartbeat is stale', async () => {
    const { session, local } = await boot({ [WORKSPACE]: '{"tasks":[1]}' }, { [SB]: '{"a":1}', 'mindflow.session.v1': '{"email":"a@b.c"}', 'mindflow.workspace.active.v1': 'user-a', 'mindflow.tab.lastActive.v1': String(Date.now() - 10 * 60_000) })
    expect(session.getItem(SB)).toBeNull()
    expect(session.getItem('mindflow.session.v1')).toBeNull()
    expect(session.getItem('mindflow.workspace.active.v1')).toBeNull()
    expect(local.getItem(WORKSPACE)).toBe('{"tasks":[1]}')
  })

  it('a brand-new tab (empty sessionStorage) starts signed out', async () => {
    const { session } = await boot({}, {})
    expect(session.getItem(SB)).toBeNull()
    expect(session.getItem('mindflow.session.v1')).toBeNull()
  })
})
