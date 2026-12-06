// A brand-new workspace: no notes, tasks, events, reminders, folders or tags. Only neutral defaults (settings, the
// browser's time zone). Real content comes from the signed-in user's database rows or from what they create.
import type { WorkspaceState } from './types'
import { browserTimezone } from './time'

export function createEmptyState(): WorkspaceState {
  return {
    version: 1,
    folders: [], notes: [], tasks: [], events: [], reminders: [], notifications: [], chat: [],
    profile: { name: '', email: '', timezone: browserTimezone() },
    settings: { theme: 'system', largeText: false, highContrast: false, reduceMotion: false, aiEnabled: true, aiCloudConsent: false, aiMinimalContext: true },
  }
}
