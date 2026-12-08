import { useEffect, useState } from 'react'

/** Suspense fallback that shows nothing for a moment, then a quiet status line, so fast loads never flash a loading message. */
export function DelayedFallback({ ms = 400 }: { ms?: number }) {
  const [show, setShow] = useState(false)
  useEffect(() => { const id = window.setTimeout(() => setShow(true), ms); return () => window.clearTimeout(id) }, [ms])
  return show ? <p role="status" className="p-6 text-sm text-muted">Loading…</p> : null
}
