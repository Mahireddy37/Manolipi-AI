import { lazy, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Shell } from '../components/layout/Shell'
import { ConfirmEmailPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, UpdatePasswordPage } from '../features/auth/AuthPages'
import { DelayedFallback } from '../components/ui/DelayedFallback'
import { useSession } from '../data/hooks'
import { LandingPage } from '../features/landing/LandingPage'
import { useAuthReady } from '../lib/authSync'
import { useHydration } from '../lib/workspaceSync'
import { Providers } from './providers'
import { useJustSignedOut } from './useJustSignedOut'

// The signed-in application chunk. It is loaded only for the auth pages and protected routes (see Root.tsx); the public
// landing page never pulls it in. Each workspace page is its own chunk, fetched on first visit and warmed while idle.
const pages = {
  dashboard: () => import('../features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  notes: () => import('../features/notes/NotesPage').then((m) => ({ default: m.NotesPage })),
  noteEditor: () => import('../features/notes/NoteEditorPage').then((m) => ({ default: m.NoteEditorPage })),
  search: () => import('../features/search/SearchPage').then((m) => ({ default: m.SearchPage })),
  tasks: () => import('../features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })),
  calendar: () => import('../features/calendar/CalendarPage').then((m) => ({ default: m.CalendarPage })),
  reminders: () => import('../features/reminders/RemindersPage').then((m) => ({ default: m.RemindersPage })),
  notifications: () => import('../features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
  assistant: () => import('../features/assistant/AssistantPage').then((m) => ({ default: m.AssistantPage })),
  settings: () => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
}
const DashboardPage = lazy(pages.dashboard)
const NotesPage = lazy(pages.notes)
const NoteEditorPage = lazy(pages.noteEditor)
const SearchPage = lazy(pages.search)
const TasksPage = lazy(pages.tasks)
const CalendarPage = lazy(pages.calendar)
const RemindersPage = lazy(pages.reminders)
const NotificationsPage = lazy(pages.notifications)
const AssistantPage = lazy(pages.assistant)
const SettingsPage = lazy(pages.settings)

/**
 * Once a signed-in user is in and their workspace has loaded, fetch the remaining page chunks in idle time so moving between
 * pages never waits. Waiting for the workspace keeps this work out of the way of the first load and its database pull.
 */
function useWarmPages(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const warm = () => { for (const load of Object.values(pages)) void load().catch(() => undefined) }
    const idle = 'requestIdleCallback' in window // missing in some Safari versions
    const id = idle ? window.requestIdleCallback(warm, { timeout: 4000 }) : window.setTimeout(warm, 1500)
    return () => (idle ? window.cancelIdleCallback(id) : window.clearTimeout(id))
  }, [enabled])
}

/**
 * Signed out, "/" is the public landing page; every other protected path still goes to Login (so does "/" right after signing
 * out). Signed in, "/" is the dashboard.
 */
function ProtectedLayout() {
  const session = useSession()
  const { pathname } = useLocation()
  const hydration = useHydration()
  useWarmPages(!!session && !session.demo && hydration !== 'loading' && hydration !== 'idle')
  const signedIn = !!session && !session.demo
  const justSignedOut = useJustSignedOut(signedIn)
  const authReady = useAuthReady()
  if (!signedIn && pathname === '/' && !justSignedOut) return <LandingPage />
  if (signedIn && !authReady) return <DelayedFallback />
  return <RequireAuth><Shell /></RequireAuth>
}

export function App() {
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
