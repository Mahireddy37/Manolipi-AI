import { useEffect, useLayoutEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Shell } from '../components/layout/Shell'
import { ConfirmEmailPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, UpdatePasswordPage } from '../features/auth/AuthPages'
import { useSession } from '../data/hooks'
import { LandingPage } from '../features/landing/LandingPage'
import { useHydration } from '../lib/workspaceSync'
import { AssistantPage, CalendarPage, DashboardPage, NoteEditorPage, NotesPage, NotificationsPage, preparePage, RemindersPage, SearchPage, SettingsPage, TasksPage, warmPages } from './pages'
import { Providers } from './providers'
import { useJustSignedOut } from './useJustSignedOut'

// The signed-in application chunk. It is loaded only for the auth pages and protected routes (see Root.tsx); the public
// landing page never pulls it in. Each workspace page is its own chunk (pages.tsx).
export { preparePage }

/**
 * Once a signed-in user is in and their workspace has loaded, fetch the remaining page chunks in idle time so moving between
 * pages never waits. Waiting for the workspace keeps this work out of the way of the first load and its database pull.
 */
function useWarmPages(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const idle = 'requestIdleCallback' in window // missing in some Safari versions
    const id = idle ? window.requestIdleCallback(warmPages, { timeout: 4000 }) : window.setTimeout(warmPages, 1500)
    return () => (idle ? window.cancelIdleCallback(id) : window.clearTimeout(id))
  }, [enabled])
}

/**
 * Signed out, "/" is the public landing page; every other protected path still goes to Login (so does "/" right after signing
 * out). Signed in, "/" is the dashboard. The stored session decides at once: the app never waits for Supabase to confirm it
 * (authSync.ts does that in the background and ends the session if it is over).
 */
function ProtectedLayout() {
  const session = useSession()
  const { pathname } = useLocation()
  const hydration = useHydration()
  useWarmPages(!!session && !session.demo && hydration !== 'loading' && hydration !== 'idle')
  const signedIn = !!session && !session.demo
  const justSignedOut = useJustSignedOut(signedIn)
  if (!signedIn && pathname === '/' && !justSignedOut) return <LandingPage />
  return <RequireAuth><Shell /></RequireAuth>
}

export function App() {
  // The real interface is in the document: drop the boot script's static copy before the browser paints.
  useLayoutEffect(() => { document.getElementById('mf-shell')?.remove() }, [])
  return (
    <Providers>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/confirm" element={<ConfirmEmailPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/update-password" element={<UpdatePasswordPage />} />
      <Route element={<ProtectedLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="notes" element={<NotesPage />} />
        <Route path="notes/:noteId" element={<NoteEditorPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="tasks" element={<Navigate to="/tasks/today" replace />} />
        <Route path="tasks/:view" element={<TasksPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="reminders" element={<RemindersPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="assistant" element={<AssistantPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Providers>
  )
}
