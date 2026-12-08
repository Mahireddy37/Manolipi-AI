import { useCallback, useLayoutEffect, useState } from 'react'

const KEY = 'mindflow.landing.theme'
type Mode = 'light' | 'dark'

const systemMode = (): Mode => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
function stored(): Mode | null {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null } catch { return null }
}

/**
 * Light/dark toggle for the signed-out landing page. It only touches <html data-theme> and its own storage key, never the
 * workspace settings (signed-out visitors have none). Signed-in accounts keep their own theme from Settings.
 *
 * The page is prerendered, so the first render must match the build-time markup: the mode is read in a layout effect
 * (before the browser paints). The boot script in index.html has already set <html data-theme> the same way, so the
 * colours are right from the very first frame.
 */
export function useLandingTheme() {
  const [mode, setMode] = useState<Mode | null>(null)
  useLayoutEffect(() => { setMode(stored() ?? (document.documentElement.dataset.theme === 'dark' ? 'dark' : systemMode())) }, [])
  useLayoutEffect(() => { if (mode) document.documentElement.dataset.theme = mode }, [mode])
  const toggle = useCallback(() => setMode((m) => {
    const next: Mode = m === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem(KEY, next) } catch { /* storage blocked: the choice just lasts for this visit */ }
    return next
  }), [])
  return { mode: mode ?? 'light', toggle }
}
