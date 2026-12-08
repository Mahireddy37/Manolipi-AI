// Domain types. Shapes follow the DPR data model (Chapter 09) so a FastAPI backend can adopt them later.
// IDs are stable UUIDs so notes, tasks, events and reminders can reference each other across views.

export type ID = string

export interface Folder {
  id: ID
  name: string
  parentId: ID | null
  createdAt: string
}

/** Tiptap / ProseMirror document JSON (structured editor content). */
export type EditorJSON = { type: string; attrs?: Record<string, unknown>; content?: EditorJSON[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }

export interface Note {
  id: ID
  folderId: ID | null
  title: string
  contentJson: EditorJSON
  plainText: string // derived searchable projection
  tags: string[]
  favorite: boolean
  pinned: boolean
  aiExcluded: boolean
  revision: number
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  deletedAt: string | null
}

export type TaskStatus = 'backlog' | 'in_progress' | 'completed'
export type Priority = 'low' | 'medium' | 'high'

export interface Subtask {
  id: ID
  title: string
  done: boolean
}

export interface Task {
  id: ID
  title: string
  description: string
  status: TaskStatus
  priority: Priority
  dueDate: string | null // YYYY-MM-DD (date-only deadline)
  dueTime: string | null // HH:mm, optional
  timezone: string // IANA zone that dueDate/dueTime are expressed in
  subtasks: Subtask[]
  tags: string[]
  noteId: ID | null
  sourceBlockId: string | null
  sourceText: string | null
  createdAt: string
  completedAt: string | null
}

export interface CalendarEvent {
  id: ID
  title: string
  description: string
  allDay: boolean
  startDate: string // YYYY-MM-DD
  startTime: string | null // HH:mm (null when all-day)
  endDate: string
  endTime: string | null
  timezone: string
  createdAt: string
}

export type RepeatRule = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'
export type Channel = 'in_app' | 'browser_demo'

export interface Reminder {
  id: ID
  title: string
  taskId: ID | null
  noteId: ID | null
  eventId: ID | null
  scheduleLocal: string // YYYY-MM-DDTHH:mm wall-clock time in `timezone`
  timezone: string
  repeat: RepeatRule
  channel: Channel
  enabled: boolean
  disabledByTask: boolean // true when switched off automatically because its task was completed
  firedOnce: boolean // one-time reminders stop after firing
  nextFireAt: string | null // ISO UTC instant of next occurrence; null when none remain
  version: number
  createdAt: string
}

export type NotificationState = 'delivered' | 'snoozed' | 'dismissed'
export type NotificationKind = 'reminder' | 'test' | 'system'

export interface AppNotification {
  id: ID
  kind: NotificationKind
  reminderId: ID | null
  occurrenceAt: string | null // ISO UTC; with reminderId it identifies the logical occurrence
  snoozeParentId: ID | null
  title: string
  body: string
  link: string | null
  firedAt: string
  state: NotificationState
  snoozeUntil: string | null
  seenAt: string | null // "seen by user" is tracked separately from delivery
  /** Demo/offline notifications are made in this browser; signed-in accounts get theirs from the server ('server'). */
  delivery: 'simulated_in_app' | 'simulated_browser' | 'local_test' | 'server'
  /** Server notifications only. */
  category?: 'reminder' | 'task_due' | 'task_overdue' | 'event_start' | 'test' | 'system'
  /** Web Push progress. 'accepted' = the push service took it; it does NOT mean a device showed it. */
  push?: 'not_requested' | 'pending' | 'accepted' | 'no_subscription' | 'failed'
  /** Reported by a device's service worker: 'shown' = it displayed a system notification; 'app_open' = the app was on screen. */
  deviceReceipt?: 'shown' | 'app_open' | null
  deviceReceiptAt?: string | null
}

// ---- AI assistant (demo) ----
export type ProposalStatus = 'pending' | 'confirmed' | 'cancelled'

export interface Proposal {
  id: ID
  intent: 'create_task' | 'create_reminder'
  title: string
  date: string | null // YYYY-MM-DD (null when unknown — never invented)
  time: string | null // HH:mm
  needsMeridiem: boolean // "tomorrow at 10": AM/PM unknown, user must choose
  repeat: RepeatRule
  priority: Priority
  timezone: string
  noteId: ID | null
  sourceBlockId: string | null
  status: ProposalStatus
  createdEntityId: ID | null
}

export interface Citation {
  noteId: ID
  blockId: string | null
  title: string
  snippet: string
}

export interface ChatMessage {
  id: ID
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  scopeLabel?: string
  citations?: Citation[]
  proposals?: Proposal[]
  simulated?: boolean
}

// ---- Profile / settings ----
export interface Profile {
  name: string
  email: string
  timezone: string
}

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  largeText: boolean
  highContrast: boolean
  reduceMotion: boolean
  aiEnabled: boolean
  aiCloudConsent: boolean // demo only: nothing is ever sent to a cloud provider in this phase
  aiMinimalContext: boolean
  /** Notification preferences (stored per account on the server). Optional so older browser copies stay valid. */
  notifyTaskDue?: boolean
  notifyOverdue?: boolean
  notifyEvents?: boolean
  eventLeadMinutes?: number
}

export interface WorkspaceState {
  version: 1
  folders: Folder[]
  notes: Note[]
  tasks: Task[]
  events: CalendarEvent[]
  reminders: Reminder[]
  notifications: AppNotification[]
  chat: ChatMessage[]
  profile: Profile
  settings: Settings
}

export interface Session {
  email: string
  name: string
  demo: boolean
  startedAt: string
}
