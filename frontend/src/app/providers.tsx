import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useWorkspace } from '../data/hooks'
import { processDueReminders } from '../data/repository'
import { BOOT_PREFS_KEY, getSession } from '../data/store'
import { startAuthSync } from '../lib/authSync'
import { trackLocation } from '../lib/assistantContext'
import { serverNotifications } from '../lib/inbox'
import { playChime } from '../lib/sound'
import { onNewNotifications, startRealtime } from '../lib/realtime'
import { startWorkspaceSync } from '../lib/workspaceSync'
import { ToastProvider, useToast } from '../components/ui/Toast'

/** Applies theme + accessibility preferences to <html>, before paint, and leaves them for the boot script of the next visit. */
function PreferenceApplier() {
  const { settings } = useWorkspace()
  useLayoutEffect(() => {
    const root = document.documentElement
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && mq.matches)
      root.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    mq.addEventListener('change', apply)
    root.dataset.contrast = settings.highContrast ? 'high' : 'normal'
    root.dataset.motion = settings.reduceMotion ? 'reduce' : 'normal'
    root.style.setProperty('--font-scale', settings.largeText ? '1.125' : '1')
    try {
      const { theme, highContrast, reduceMotion, largeText } = settings
      if (getSession()) localStorage.setItem(BOOT_PREFS_KEY, JSON.stringify({ theme, highContrast, reduceMotion, largeText }))
    } catch { /* storage unavailable */ }
    return () => mq.removeEventListener('change', apply)
  }, [settings])
  return null
}

/**
 * Demo / offline delivery engine: while the app is open, due reminders become (simulated) inbox notifications. Signed-in
 * accounts never use it: their reminders are delivered by the server worker (in the inbox and by Web Push, with the tab closed),
 * and running both would fire every reminder twice.
 */
function DeliveryEngine() {
  const toast = useToast()
  useEffect(() => {
    const tick = () => {
      if (serverNotifications()) return
      const created = processDueReminders()
      for (const n of created) {
        toast(`Reminder (simulated): ${n.title}`)
        if (n.delivery === 'simulated_browser' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(`[Demo] ${n.title}`, { body: n.body })
          } catch {
            /* some browsers block constructing notifications outside a service worker */
          }
        }
      }
    }
    tick()
    const id = window.setInterval(tick, 10_000)
    return () => window.clearInterval(id)
  }, [toast])
  return null
}

/** In-app alert for server notifications that arrive (through realtime) while the app is on screen. */
function NotificationAlerts() {
  const toast = useToast()
  useEffect(() => onNewNotifications((list) => {
    if (document.visibilityState !== 'visible') return // the device notification covers a hidden tab
    for (const n of list.slice(0, 3)) toast(n.body ? `${n.title} · ${n.body}` : n.title)
    playChime()
  }), [toast])
  return null
}

/** Remembers the page the user is on so the assistant can use it as context. */
function ContextTracker() {
  const { pathname, search } = useLocation()
  useEffect(() => trackLocation(pathname, search), [pathname, search])
  return null
}

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => startAuthSync(), [])
  useEffect(() => startWorkspaceSync(), [])
  useEffect(() => startRealtime(), [])
  return (
    <ToastProvider>
      <PreferenceApplier />
      <DeliveryEngine />
      <NotificationAlerts />
      <ContextTracker />
      {children}
    </ToastProvider>
  )
}
