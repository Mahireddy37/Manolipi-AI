import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useWorkspace } from '../data/hooks'
import { processDueReminders } from '../data/repository'
import { startAuthSync } from '../lib/authSync'
import { trackLocation } from '../lib/assistantContext'
import { startWorkspaceSync } from '../lib/workspaceSync'
import { ToastProvider, useToast } from '../components/ui/Toast'

/** Applies theme + accessibility preferences to <html>. */
function PreferenceApplier() {
  const { settings } = useWorkspace()
  useEffect(() => {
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
    return () => mq.removeEventListener('change', apply)
  }, [settings])
  return null
}

/**
 * Demo delivery engine: while the app is open, due reminders become inbox notifications.
 * It is clearly NOT background delivery — that needs the backend worker planned for a later phase.
 */
function DeliveryEngine() {
  const toast = useToast()
  useEffect(() => {
    const tick = () => {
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

/** Remembers the page the user is on so the assistant can use it as context. */
function ContextTracker() {
  const { pathname, search } = useLocation()
  useEffect(() => trackLocation(pathname, search), [pathname, search])
  return null
}

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => startAuthSync(), [])
  useEffect(() => startWorkspaceSync(), [])
  return (
    <ToastProvider>
      <PreferenceApplier />
      <DeliveryEngine />
      <ContextTracker />
      {children}
    </ToastProvider>
  )
}
