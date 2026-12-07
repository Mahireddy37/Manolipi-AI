import { useCallback, useEffect, useState } from 'react'

const KEY = 'mindflow.landing.theme'
type Mode = 'light' | 'dark'

const systemMode = (): Mode => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
function stored(): Mode | null {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null } catch { return null }
}

/**
 * Light/dark toggle for the signed-out landing page. It only touches <html data-theme> and its own storage key, never the
 * workspace settings (signed-out visitors have none). Signed-in accounts keep their own theme from Settings.
 */
export function useLandingTheme() {
  const [mode, setMode] = useState<Mode>(() => stored() ?? (document.documentElement.dataset.theme === 'dark' ? 'dark' : systemMode()))
  useEffect(() => { document.documentElement.dataset.theme = mode }, [mode])
  const toggle = useCallback(() => setMode((m) => {
    const next: Mode = m === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem(KEY, next) } catch { /* storage blocked: the choice just lasts for this visit */ }
    return next
  }), [])
  return { mode, toggle }
}
