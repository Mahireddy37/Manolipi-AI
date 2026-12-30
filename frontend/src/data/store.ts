// Browser-persisted workspace store. The UI never touches localStorage directly: it reads state through
// hooks.ts and mutates it through repository.ts, so a FastAPI client can replace this module later.
import type { Session, WorkspaceState } from './types'
import '../lib/authStorage' // settles the stored sign-in records before they are read below
import { createEmptyState } from './emptyState'

const BASE_KEY = 'mindflow.workspace.v1'
const SESSION_KEY = 'mindflow.session.v1'
// Each signed-in account gets its own browser copy of the workspace, so signing out or switching accounts can never
// show (or mirror into the database) another account's data. `ACTIVE_KEY` remembers whose copy is loaded.
const ACTIVE_KEY = 'mindflow.workspace.active.v1'
const ADOPTED_KEY = 'mindflow.workspace.adopted.v1'
const scopedKey = (userId: string | null) => (userId ? `${BASE_KEY}:${userId}` : `${BASE_KEY}:signed-out`)
const readActive = (): string | null => { try { return localStorage.getItem(ACTIVE_KEY) } catch { return null } }
let KEY = readActive() ? scopedKey(readActive()) : BASE_KEY

export type PersistStatus = 'ok' | 'error'

let state: WorkspaceState = load()
let persistStatus: PersistStatus = 'ok'
const listeners = new Set<() => void>()

function load(): WorkspaceState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as WorkspaceState
      if (parsed && parsed.version === 1 && Array.isArray(parsed.notes)) return parsed
    }
  } catch {
    /* corrupted or unavailable storage: start from an empty workspace */
  }
  return createEmptyState() // not persisted until the user creates something or their rows are loaded
}

function emit() {
  listeners.forEach((l) => l())
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
    persistStatus = 'ok'
  } catch {
    persistStatus = 'error' // surfaced as the "Save failed" state in the editor
  }
}

export function getState(): WorkspaceState {
  return state
}
export function getPersistStatus(): PersistStatus {
  return persistStatus
}

export function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Apply an immutable update and persist it. Returns false if the browser refused to store it. */
const recordIds = (st: WorkspaceState) => [...st.folders, ...st.notes, ...st.tasks, ...st.events, ...st.reminders].map((x) => x.id)

// Ids the user deleted here that the database may still hold. They stop a slow or reloaded pull from bringing the row back,
// and are cleared once the deletion reached the database. Kept next to the workspace copy: wipe the copy and they go too.
const tombKey = () => `${KEY}:deleted`
export function getTombstones(): string[] {
  try { return JSON.parse(localStorage.getItem(tombKey()) ?? '[]') as string[] } catch { return [] }
}
export function clearTombstones(done: string[]): void {
  try {
    const gone = new Set(done)
    const left = getTombstones().filter((id) => !gone.has(id))
    if (left.length) localStorage.setItem(tombKey(), JSON.stringify(left)); else localStorage.removeItem(tombKey())
  } catch { /* storage unavailable */ }
}
/** Marks records as deleted here (the mirror then deletes them from the database). Used where state is replaced wholesale. */
export function addTombstones(ids: string[]): void {
  if (!ids.length) return
  try { localStorage.setItem(tombKey(), JSON.stringify([...new Set([...getTombstones(), ...ids])])) } catch { /* storage unavailable */ }
}
function recordDeletions(before: WorkspaceState, after: WorkspaceState) {
  const now = new Set(recordIds(after))
  const removed = recordIds(before).filter((id) => !now.has(id))
  if (!removed.length) return
  try { localStorage.setItem(tombKey(), JSON.stringify([...new Set([...getTombstones(), ...removed])])) } catch { /* storage unavailable */ }
}

export function mutate(fn: (s: WorkspaceState) => WorkspaceState): boolean {
  const prev = state
  state = fn(state)
  recordDeletions(prev, state)
  persist()
  emit()
  return persistStatus === 'ok'
}

export function replaceState(next: WorkspaceState): void {
  state = next
  persist()
  emit()
}

/**
 * Called when the signed-in account changes (or on sign-out, with null). Loads that account's own workspace copy.
 * Data saved before accounts were separated (the old shared key) is handed to the first account that signs in.
 * `forget` also deletes the browser copy being left (Sign out, once everything in it has reached the database).
 */
export function switchWorkspaceOwner(userId: string | null, forget = false): void {
  const next = scopedKey(userId)
  if (next === KEY) return
  try {
    if (forget && KEY.startsWith(`${BASE_KEY}:`)) { localStorage.removeItem(KEY); localStorage.removeItem(tombKey()) }
    if (userId) localStorage.setItem(ACTIVE_KEY, userId)
    else localStorage.removeItem(ACTIVE_KEY)
    if (userId && localStorage.getItem(next) === null && !localStorage.getItem(ADOPTED_KEY)) {
      const legacy = localStorage.getItem(BASE_KEY)
      if (legacy) { localStorage.setItem(next, legacy); localStorage.removeItem(BASE_KEY) }
      localStorage.setItem(ADOPTED_KEY, userId)
    }
    if (!userId) localStorage.removeItem(next) // nothing is kept for the signed-out state
  } catch { /* storage unavailable */ }
  KEY = next
  state = load()
  emit()
}
/** Which workspace copy is loaded. Lets slow work notice that the account changed under it. */
export const workspaceKey = () => KEY

/** Takes over the sign-in another tab just wrote: that account's workspace first, then the session itself. */
function followOtherTabs(): void {
  const owner = readActive()
  if (KEY !== scopedKey(owner) && (owner || KEY !== BASE_KEY)) {
    KEY = scopedKey(owner)
    state = load()
    emit()
  }
  sessionListeners.forEach((l) => l())
}

// Keep several tabs in sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_KEY || e.key === ACTIVE_KEY || e.key === null) return followOtherTabs() // signed in or out elsewhere
    if (e.key === KEY && e.newValue) {
      try {
        state = JSON.parse(e.newValue) as WorkspaceState
        emit()
      } catch {
        /* ignore */
      }
    }
  })
  // A page the browser kept frozen for Back/Forward missed those events.
  window.addEventListener('pageshow', (e) => { if (e.persisted) followOtherTabs() })
}

// ---- Session record, shared by every tab (never stores a password) ----
export function getSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}
export function setSession(s: Session | null): void {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignore */
  }
  sessionListeners.forEach((l) => l())
}
const sessionListeners = new Set<() => void>()
export function subscribeSession(l: () => void): () => void {
  sessionListeners.add(l)
  return () => sessionListeners.delete(l)
}
let cachedRaw: string | null | undefined
let cachedSession: Session | null = null
export function getSessionSnapshot(): Session | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(SESSION_KEY)
  } catch {
    /* ignore */
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    try {
      cachedSession = raw ? (JSON.parse(raw) as Session) : null
    } catch {
      cachedSession = null
    }
  }
  return cachedSession
}
