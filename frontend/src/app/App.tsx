import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Shell } from '../components/layout/Shell'
import { ConfirmEmailPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, UpdatePasswordPage } from '../features/auth/AuthPages'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { useSession } from '../data/hooks'
import { NotesPage } from '../features/notes/NotesPage'
const NoteEditorPage = lazy(() => import('../features/notes/NoteEditorPage').then((m) => ({ default: m.NoteEditorPage })))
import { SearchPage } from '../features/search/SearchPage'
import { TasksPage } from '../features/tasks/TasksPage'
const CalendarPage = lazy(() => import('../features/calendar/CalendarPage').then((m) => ({ default: m.CalendarPage })))
import { RemindersPage } from '../features/reminders/RemindersPage'
import { NotificationsPage } from '../features/notifications/NotificationsPage'
const AssistantPage = lazy(() => import('../features/assistant/AssistantPage').then((m) => ({ default: m.AssistantPage })))
const LandingPage = lazy(() => import('../features/landing/LandingPage').then((m) => ({ default: m.LandingPage })))
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))

/** Signed out, "/" is the public landing page; every other protected path still goes to Login. Signed in, "/" is the dashboard. */
function ProtectedLayout() {
  const session = useSession()
  const { pathname } = useLocation()
  if ((!session || session.demo) && pathname === '/') return <LandingPage />
  return <RequireAuth><Shell /></RequireAuth>
}

export function App() {
  return (
    <Suspense fallback={<p role="status" className="p-6 text-sm text-muted">Loading…</p>}>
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
    </Suspense>
  )
}
