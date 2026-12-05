import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPersistStatus, getSessionSnapshot, getState, subscribe, subscribeSession } from './store'
import type { Session, WorkspaceState } from './types'

/** Subscribe to the whole workspace. Derive views with useMemo in the component. */
export function useWorkspace(): WorkspaceState {
  return useSyncExternalStore(subscribe, getState, getState)
}

export function usePersistStatus() {
  return useSyncExternalStore(subscribe, getPersistStatus, getPersistStatus)
}

export function useSession(): Session | null {
  return useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionSnapshot)
}

/** Re-renders on an interval so "overdue" / "today" derived values stay current. */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}
