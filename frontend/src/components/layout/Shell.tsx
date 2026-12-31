import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Menu as MenuIcon, X } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { Logo } from './Logo'
import { IconButton } from '../ui/Button'
import { PageSkeleton } from '../ui/Skeleton'
import { useFocusTrap } from '../ui/useFocusTrap'
import { usePersistStatus } from '../../data/hooks'
import { useHydration } from '../../lib/workspaceSync'
import { LiveStatus } from './LiveStatus'

/** `startCollapsed` is only passed at build time, when the static boot copy of the shell is rendered (app/prerender.tsx). */
export function Shell({ startCollapsed }: { startCollapsed?: boolean }) {
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    if (startCollapsed !== undefined) return startCollapsed
    try {
      const v = localStorage.getItem('mindflow.sidebar.collapsed')
      if (v === '1' || v === '0') return v === '1'
    } catch { /* storage blocked */ }
    return typeof window !== 'undefined' && window.innerWidth < 1024 // tablet default
  })
  const toggleSidebar = () => setCollapsed((c) => { try { localStorage.setItem('mindflow.sidebar.collapsed', c ? '0' : '1') } catch { /* ignore */ } return !c })
  const drawer = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const persist = usePersistStatus()
  const hydration = useHydration()
  useFocusTrap(drawer, open, () => setOpen(false))

  useEffect(() => setOpen(false), [location.pathname])

  // Ctrl/Cmd+K opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        navigate('/search?focus=1')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  return (
    <div className="min-h-screen bg-bg text-ink md:flex">
      <a href="#main" className="sr-only-focusable fixed left-3 top-3 z-[70] rounded-md bg-primary px-3 py-1.5 text-sm text-white">Skip to content</a>

      {/* Desktop sidebar */}
      <aside aria-label="Sidebar" className={`sticky top-0 hidden h-screen shrink-0 overflow-hidden border-r border-line bg-sidebar transition-[width] duration-200 ease-out md:block ${collapsed ? 'w-16' : 'w-64'}`}>
        <Sidebar collapsed={collapsed} onToggle={toggleSidebar} />
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-sidebar px-3 md:hidden">
        <IconButton label="Open navigation" aria-expanded={open} aria-controls="mobile-drawer" onClick={() => setOpen(true)}>
          <MenuIcon size={20} />
        </IconButton>
        <Logo size={22} />
        <span className="text-sm font-semibold">Manolipi</span>
      </header>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div ref={drawer} id="mobile-drawer" role="dialog" aria-modal="true" aria-label="Navigation" className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-line bg-sidebar shadow-xl">
            <div className="absolute right-2 top-2 z-10">
              <IconButton label="Close navigation" onClick={() => setOpen(false)}><X size={18} /></IconButton>
            </div>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 focus:outline-none">
        {persist === 'error' && (
          <div role="alert" className="border-b border-line bg-danger-soft px-4 py-2 text-sm text-ink">
            Browser storage is full or blocked, so recent changes may not survive a refresh. Export your workspace from Settings.
          </div>
        )}
        {hydration === 'error' && <div role="alert" className="border-b border-line bg-danger-soft px-4 py-2 text-sm text-ink">Couldn't load your saved workspace. Nothing was changed; retrying automatically. Changes made now will be saved once loading succeeds.</div>}
        <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
        <LiveStatus />
      </main>
    </div>
  )
}
