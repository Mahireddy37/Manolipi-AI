import { useEffect, useState } from 'react'
import { useRealtimeState } from '../../lib/realtime'

/**
 * Subtle notice when live sync is unavailable. Nothing is shown while connected or during short blips (a few seconds), so a
 * normal reconnect never flickers. Saving still works without it (REST), which the text says.
 */
export function LiveStatus() {
  const rt = useRealtimeState()
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false)
  const [show, setShow] = useState(false)
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  const down = offline || rt === 'reconnecting' || rt === 'connecting'
  useEffect(() => {
    if (!down) { setShow(false); return }
    const t = window.setTimeout(() => setShow(true), offline ? 0 : rt === 'connecting' ? 15_000 : 4000)
    return () => window.clearTimeout(t)
  }, [down, offline, rt])
  if (!show || rt === 'off' && !offline) return null
  return (
    <div role="status" className="pointer-events-none fixed bottom-3 right-3 z-40 flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted shadow-sm">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-warning" />
      {offline ? 'Offline · changes are kept and saved when you reconnect' : 'Live updates paused · reconnecting'}
    </div>
  )
}
