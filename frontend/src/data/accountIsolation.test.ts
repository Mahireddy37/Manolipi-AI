import { beforeAll, describe, expect, it } from 'vitest'

// Minimal in-memory localStorage / sessionStorage so the browser store can run under Node.
const makeStorage = (m: Map<string, string>): Storage => ({
  getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
  setItem: (k: string, v: string) => void m.set(k, String(v)),
  removeItem: (k: string) => void m.delete(k),
  clear: () => m.clear(),
  key: (i: number) => [...m.keys()][i] ?? null,
  get length() { return m.size },
})
const g = globalThis as unknown as Record<string, unknown>
g.localStorage = makeStorage(new Map())
g.sessionStorage = makeStorage(new Map())

type Store = typeof import('./store')
type Repo = typeof import('./repository')
let store: Store
let repo: Repo
beforeAll(async () => {
  store = await import('./store')
  repo = await import('./repository')
})

describe('account isolation of the browser workspace', () => {
  it('gives each account its own copy and clears everything on sign-out', () => {
    store.switchWorkspaceOwner('user-a')
    repo.createTask({ title: 'Alice private task' })
    expect(store.getState().tasks.some((t) => t.title === 'Alice private task')).toBe(true)

    store.switchWorkspaceOwner(null) // sign-out
    expect(store.getState().tasks.some((t) => t.title === 'Alice private task')).toBe(false)

    store.switchWorkspaceOwner('user-b') // another account on the same browser
    expect(store.getState().tasks.some((t) => t.title === 'Alice private task')).toBe(false)
    repo.createTask({ title: 'Bob private task' })

    store.switchWorkspaceOwner('user-a') // Alice signs back in: her data is intact, Bob's is not visible
    const titles = store.getState().tasks.map((t) => t.title)
    expect(titles).toContain('Alice private task')
    expect(titles).not.toContain('Bob private task')
  })
})

describe('edits waiting for upload and cache clearance', () => {
  it('remembers edits per account until they are uploaded, and a clean sign-out removes every trace of the copy', () => {
    store.switchWorkspaceOwner('user-c')
    const t = repo.createTask({ title: 'Carol' })
    repo.updateSettings({ theme: 'dark' })
    store.markSynced()
    expect(Object.keys(store.getPending()).sort()).toEqual([t.id, 'settings.theme'].sort())
    store.settlePending((id) => id === t.id)
    expect(Object.keys(store.getPending())).toEqual([t.id])
    store.switchWorkspaceOwner('user-d')
    expect(store.getPending()).toEqual({})
    expect(store.hasSyncedCopy()).toBe(false)
    store.switchWorkspaceOwner('user-c')
    expect(store.hasSyncedCopy()).toBe(true)
    store.switchWorkspaceOwner(null, true)
    const left = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.includes('user-c') || k.includes('signed-out'))
    expect(left).toEqual([])
  })
})
