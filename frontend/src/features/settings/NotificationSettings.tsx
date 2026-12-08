import { useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Banner } from '../../components/ui/Display'
import { Select, Toggle } from '../../components/ui/Form'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { updateSettings } from '../../data/repository'
import { api, ApiError } from '../assistant/api'
import { deliveryOf } from '../notifications/NotificationsPage'
import { serverNotifications } from '../../lib/inbox'
import { disablePush, enablePush, type PushState } from '../../lib/push'
import { setSoundEnabled, soundEnabled } from '../../lib/sound'
import { supabase } from '../../lib/supabase'
import { syncContext } from '../../lib/workspaceSync'
import { fetchNotifications } from '../../lib/workspacePull'

/** A short, honest reason for a failed device-notification setup, taken from the browser's own error. */
export function pushFailureReason(e: unknown): string {
  const name = e instanceof Error ? e.name : ''
  const msg = e instanceof Error ? e.message : String(e)
  if (name === 'AbortError' || /push service/i.test(msg)) return "the browser's push service could not be reached or is turned off — check VPN/ad blockers, or in Brave enable Use Google Services for Push Messaging"
  if (name === 'NotAllowedError') return 'the browser blocked the request'
  if (name === 'InvalidStateError') return 'another push subscription already exists — turn site notifications off and on in browser settings'
  if (name === 'SecurityError') return 'this page is not allowed to use push (needs https and a normal, non-private window)'
  if (/sign in/i.test(msg) || /save the subscription/i.test(msg)) return msg.toLowerCase()
  return [name, msg].filter(Boolean).join(': ').slice(0, 140) || 'unknown error'
}

/** What is actually true about device notifications on this device. In-app notifications work in every case. */
export function pushMessage(push: PushState | 'busy', setupFailed: boolean | string): string {
  if (setupFailed) return `Device notification setup failed${typeof setupFailed === 'string' && setupFailed ? ` (${setupFailed})` : ''} — in-app notifications remain available.`
  switch (push) {
    case 'on': return 'Device notifications enabled.'
    case 'off': return 'Device notifications disabled — in-app notifications remain available.'
    case 'denied': return 'Browser notification permission denied — in-app notifications remain available. Allow notifications for this site in your browser settings to enable device notifications.'
    case 'unsupported': return 'Device notifications unsupported by this browser — in-app notifications remain available.'
    case 'unconfigured': return 'Device notifications are not set up on this site yet — in-app notifications remain available.'
    default: return 'Working…'
  }
}

const LEADS = [0, 5, 10, 15, 30, 60, 120, 1440]
const leadLabel = (m: number) => (m === 0 ? 'At the start time' : m < 60 ? `${m} minutes before` : m === 1440 ? '1 day before' : `${m / 60} hour${m > 60 ? 's' : ''} before`)

/**
 * Notification settings for signed-in accounts: device notifications (Web Push) on this device, what to be notified about, and a
 * test that reports only what is actually known: the push service accepting the message is not shown as "delivered"; only the
 * device's own receipt is.
 */
export function NotificationSettings({ push, setPush }: { push: PushState | 'busy'; setPush: (p: PushState | 'busy') => void }) {
  const ws = useWorkspace()
  const toast = useToast()
  const s = ws.settings
  const live = serverNotifications()
  const [testId, setTestId] = useState<string | null>(null)
  const [testNote, setTestNote] = useState('')
  const [sending, setSending] = useState(false)
  const [setupFailed, setSetupFailed] = useState<string | false>(false)
  const [sound, setSound] = useState(soundEnabled)
  const poll = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearInterval(poll.current), [])

  // The notification as the inbox knows it (updated by realtime), so the status follows the device receipt live.
  const tested = testId ? ws.notifications.find((n) => n.id === testId) : undefined
  const status = tested ? deliveryOf(tested).label : testNote

  const togglePush = async () => {
    const was = push
    setPush('busy')
    setSetupFailed(false)
    try {
      if (was === 'on') { await disablePush(); setPush('off'); toast('Device notifications turned off on this device') }
      else { const r = await enablePush(); setPush(r); toast(r === 'on' ? 'Device notifications turned on for this device' : r === 'denied' ? 'Notifications are blocked in your browser settings' : 'Device notifications were not turned on') }
    } catch (e) { console.warn('Device notification setup failed', e); setPush(was); setSetupFailed(pushFailureReason(e) || 'unknown error') }
  }

  /** Without realtime the store would not see the receipt; check the record itself for a minute as well. */
  const watch = (id: string) => {
    window.clearInterval(poll.current)
    let left = 20
    poll.current = window.setInterval(async () => {
      const ctx = syncContext()
      if (!ctx || --left < 0) return window.clearInterval(poll.current)
      const got = await fetchNotifications(ctx.workspaceId, [id]).catch(() => null)
      const n = got?.[0]
      if (n) setTestNote(deliveryOf(n).label)
      if (n?.deviceReceipt || n?.push === 'failed' || n?.push === 'no_subscription') window.clearInterval(poll.current)
    }, 3000)
  }

  const sendTest = async () => {
    setSending(true)
    setTestId(null)
    setTestNote('Sending…')
    try {
      let id: string
      try {
        const r = await api.testNotification()
        id = r.id
        setTestNote(r.push === 'accepted' ? 'Sent · device has not confirmed yet' : r.push === 'no_subscription' ? 'In-app only · no device has notifications on' : r.push === 'failed' ? 'Device notification failed' : 'Queued · it will be sent within a few minutes')
      } catch (e) {
        if (e instanceof ApiError && e.status === 429) throw e
        // The backend may be asleep or unreachable: create it directly; the scheduled worker sends it on its next pass.
        const { data, error } = await supabase!.rpc('create_test_notification')
        if (error) throw new ApiError('error', error.message.includes('wait a few seconds') ? 'Please wait a few seconds before sending another test.' : 'Could not create the test notification.', 0)
        id = data as string
        setTestNote('Queued · it will be sent within a few minutes')
      }
      setTestId(id)
      watch(id)
    } catch (e) {
      setTestNote('')
      toast(e instanceof Error ? e.message : 'Could not send the test notification.', 'error')
    } finally { setSending(false) }
  }

  if (!live) {
    return <Banner tone="blush">Device notifications and background delivery need a signed-in account. In this demo, reminders appear only while Manolipi is open.</Banner>
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {push !== 'unsupported' && push !== 'unconfigured' && (
          <Button disabled={push === 'busy' || push === 'denied'} onClick={togglePush}>{push === 'on' ? 'Disable device notifications' : 'Enable device notifications'}</Button>
        )}
        {setupFailed && <Button variant="primary" onClick={togglePush}>Retry</Button>}
        <span className="text-xs text-muted" role="status">{pushMessage(push, setupFailed)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={sending} onClick={sendTest}>Send test notification</Button>
        {status && <span className="text-xs text-muted" role="status" aria-live="polite">{status}</span>}
      </div>
      <p className="text-xs text-muted">“Shown on your device” appears only after the device itself confirms it. A message the push service accepted may still be delayed or dropped by the device or browser.</p>
      <div className="border-t border-line pt-2">
        <Toggle checked={sound} onChange={(v) => { setSound(v); setSoundEnabled(v) }} label="Notification sound" description="A short chime when a new notification arrives while Manolipi is open. Stored on this device only; the browser may block audio until you have used the page." />
        <Toggle checked={s.notifyTaskDue ?? true} onChange={(v) => updateSettings({ notifyTaskDue: v })} label="Tasks due" description="When a task is due (9:00 on the day for tasks without a time)." />
        <Toggle checked={s.notifyOverdue ?? true} onChange={(v) => updateSettings({ notifyOverdue: v })} label="Overdue tasks" description="Once, at 9:00 the day after a task was due." />
        <Toggle checked={s.notifyEvents ?? true} onChange={(v) => updateSettings({ notifyEvents: v })} label="Calendar events" description="Before an event starts (9:00 for all-day events)." />
        <div className="flex items-center justify-between gap-4 py-2">
          <label htmlFor="event-lead" className="text-sm font-medium text-ink">Event alert</label>
          <div className="w-48 shrink-0">
            <Select id="event-lead" value={s.eventLeadMinutes ?? 10} disabled={s.notifyEvents === false} onChange={(e) => updateSettings({ eventLeadMinutes: Number(e.target.value) })}>
              {(LEADS.includes(s.eventLeadMinutes ?? 10) ? LEADS : [...LEADS, s.eventLeadMinutes!].sort((a, b) => a - b)).map((m) => <option key={m} value={m}>{leadLabel(m)}</option>)}
            </Select>
          </div>
        </div>
        <p className="text-xs text-muted">Reminders always notify. Times use your profile time zone.</p>
      </div>
    </>
  )
}
