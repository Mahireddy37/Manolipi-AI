import { Navigate, Route, Routes } from 'react-router-dom'
import { Shell } from '../components/layout/Shell'
import { ConfirmEmailPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, UpdatePasswordPage } from '../features/auth/AuthPages'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { NotesPage } from '../features/notes/NotesPage'
import { NoteEditorPage } from '../features/notes/NoteEditorPage'
import { SearchPage } from '../features/search/SearchPage'
import { TasksPage } from '../features/tasks/TasksPage'
import { CalendarPage } from '../features/calendar/CalendarPage'
import { RemindersPage } from '../features/reminders/RemindersPage'
import { NotificationsPage } from '../features/notifications/NotificationsPage'
import { AssistantPage } from '../features/assistant/AssistantPage'
import { SettingsPage } from '../features/settings/SettingsPage'

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/confirm" element={<ConfirmEmailPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/update-password" element={<UpdatePasswordPage />} />
      <Route element={<RequireAuth><Shell /></RequireAuth>}>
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
  )
}
