import { lazy, useState, type ComponentType } from 'react'

// Each workspace page is its own chunk. The one a visit starts on is fetched together with the app chunk and is ready before the
// first render (preparePage); the others are fetched while idle (warmPages) or, failing that, when they are opened.
type Loader = () => Promise<{ default: ComponentType }>
const all: (() => Promise<void>)[] = []

/**
 * Like React.lazy, but a page whose code is already here renders at once. lazy() always suspends the first time, which blanks the
 * page area and lets React hold the content back for up to 300 ms.
 */
function page(load: Loader) {
  let ready: ComponentType | null = null
  const prepare = () => load().then((m) => { ready = m.default })
  const Lazy = lazy(load)
  all.push(prepare)
  function Page() {
    const [Component] = useState<ComponentType>(() => ready ?? Lazy) // fixed per visit: switching later would remount the page
    return <Component />
  }
  return Object.assign(Page, { prepare })
}

export const DashboardPage = page(() => import('../features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
export const NotesPage = page(() => import('../features/notes/NotesPage').then((m) => ({ default: m.NotesPage })))
export const NoteEditorPage = page(() => import('../features/notes/NoteEditorPage').then((m) => ({ default: m.NoteEditorPage })))
export const SearchPage = page(() => import('../features/search/SearchPage').then((m) => ({ default: m.SearchPage })))
export const TasksPage = page(() => import('../features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })))
export const CalendarPage = page(() => import('../features/calendar/CalendarPage').then((m) => ({ default: m.CalendarPage })))
export const RemindersPage = page(() => import('../features/reminders/RemindersPage').then((m) => ({ default: m.RemindersPage })))
export const NotificationsPage = page(() => import('../features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })))
export const AssistantPage = page(() => import('../features/assistant/AssistantPage').then((m) => ({ default: m.AssistantPage })))
export const SettingsPage = page(() => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))

const byPath: [RegExp, { prepare: () => Promise<void> }][] = [
  [/^\/$/, DashboardPage], [/^\/notes\/./, NoteEditorPage], [/^\/notes/, NotesPage], [/^\/search/, SearchPage], [/^\/tasks/, TasksPage],
  [/^\/calendar/, CalendarPage], [/^\/reminders/, RemindersPage], [/^\/notifications/, NotificationsPage], [/^\/assistant/, AssistantPage], [/^\/settings/, SettingsPage],
]
/** Loads the page a URL opens. Never rejects: the page then loads (and reports a failure) the ordinary way. */
export const preparePage = (pathname: string): Promise<void> => byPath.find(([re]) => re.test(pathname))?.[1].prepare().catch(() => undefined) ?? Promise.resolve()
export const warmPages = (): void => { for (const prepare of all) void prepare().catch(() => undefined) }
