import { useMemo } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Bell, CalendarDays, CheckSquare, FileText, Home, Inbox, LogOut, PanelLeftClose, PanelLeftOpen, Pin, Search, Settings, Sparkles, Star } from 'lucide-react'
import { useSession, useWorkspace } from '../../data/hooks'
import { signOut } from '../../lib/authSync'
import { eventStartMs } from '../../data/selectors'
import { formatDate, formatTime, wallClock } from '../../data/time'
import { Logo } from './Logo'

const nav = [
  { to: '/', label: 'Dashboard', icon: Home, end: true },
  { to: '/notes', label: 'Notes', icon: FileText },
  { to: '/tasks', label: 'Tasks', icon: CheckSquare },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/reminders', label: 'Reminders', icon: Bell },
  { to: '/notifications', label: 'Notifications', icon: Inbox, badge: true },
  { to: '/assistant', label: 'AI Assistant', icon: Sparkles },
]

const linkBase = 'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[0.9rem] text-ink transition-colors'

const iconBtn = 'inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-50'

export function Sidebar({ onNavigate, collapsed = false, onToggle }: { onNavigate?: () => void; collapsed?: boolean; onToggle?: () => void }) {
  const ws = useWorkspace()
  const session = useSession()
  const navigate = useNavigate()
  const unseen = ws.notifications.filter((n) => n.state === 'delivered' && !n.seenAt).length
  const tz = ws.profile.timezone

  const upcoming = useMemo(() => {
    const now = Date.now()
    return ws.events.filter((e) => eventStartMs(e) >= now - 3600_000).sort((a, b) => eventStartMs(a) - eventStartMs(b)).slice(0, 3)
  }, [ws.events])
  const pinned = ws.notes.filter((n) => n.pinned && !n.deletedAt && !n.archivedAt).slice(0, 5)

  return (
    <div className={`sidebar flex h-full flex-col gap-3 overflow-y-auto overflow-x-hidden py-3 ${collapsed ? 'items-center px-2' : 'px-3'}`}>
      <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'gap-2 px-1.5 pt-1'}`}>
        {collapsed ? null : <><Logo /><span className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold tracking-tight text-ink">Manolipi</span></>}
        {onToggle && (
          <button type="button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={onToggle} className={iconBtn}>
            {collapsed ? <PanelLeftOpen size={19} strokeWidth={1.7} /> : <PanelLeftClose size={19} strokeWidth={1.7} />}
          </button>
        )}
      </div>

      {collapsed ? (
        <button type="button" aria-label="Search or ask (Ctrl+K)" title="Search or ask (Ctrl+K)" onClick={() => { navigate('/search?focus=1'); onNavigate?.() }} className={iconBtn}><Search size={19} strokeWidth={1.7} /></button>
      ) : <button
        type="button"
        onClick={() => {
          navigate('/search?focus=1')
          onNavigate?.()
        }}
        className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-left text-sm text-muted hover:border-line-strong"
      >
        <Search size={16} aria-hidden="true" />
        <span className="flex-1">Search or ask</span>
        <kbd className="rounded border border-line bg-surface2 px-1.5 text-[0.7rem] text-muted">Ctrl+K</kbd>
      </button>}

      <nav aria-label="Main" className={`flex flex-col ${collapsed ? 'gap-1' : 'gap-0.5'}`}>
        {nav.map(({ to, label, icon: Icon, end, badge }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            title={collapsed ? label : undefined}
            aria-label={collapsed ? label : undefined}
            className={({ isActive }) => `${collapsed ? 'relative h-10 w-10 justify-center rounded-lg text-ink transition-colors' : linkBase} flex items-center ${isActive ? 'bg-selected font-medium' : 'hover:bg-hover'}`}
          >
            <Icon size={collapsed ? 19 : 18} strokeWidth={1.7} aria-hidden="true" className="text-muted" />
            {!collapsed && <span className="flex-1">{label}</span>}
            {badge && unseen > 0 && (collapsed
              ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" aria-label={`${unseen} unseen`} />
              : <span className="rounded-full bg-primary px-1.5 text-xs font-medium text-white" aria-label={`${unseen} unseen`}>{unseen}</span>
            )}
          </NavLink>
        ))}
      </nav>

      {!collapsed && <section aria-label="Upcoming events" className="mt-2">
        <h2 className="px-2.5 pb-1 text-xs font-medium text-muted">Upcoming events</h2>
        {upcoming.length === 0 ? (
          <NavLink to="/calendar" onClick={onNavigate} className={`${linkBase} text-muted hover:bg-hover`}>
            <CalendarDays size={16} strokeWidth={1.6} aria-hidden="true" className="text-faint" />
            No upcoming events
          </NavLink>
        ) : (
          upcoming.map((e) => {
            const w = wallClock(eventStartMs(e), tz)
            return (
              <NavLink key={e.id} to={`/calendar?date=${w.date}&view=day`} onClick={onNavigate} className={`${linkBase} hover:bg-hover`}>
                <CalendarDays size={16} strokeWidth={1.6} aria-hidden="true" className="text-faint" />
                <span className="min-w-0 flex-1 truncate">{e.title}</span>
                <span className="text-xs text-muted">{e.allDay ? formatDate(w.date, { month: 'short', day: 'numeric' }) : formatTime(w.time)}</span>
              </NavLink>
            )
          })
        )}
      </section>}

      {!collapsed && pinned.length > 0 && (
        <section aria-label="Pinned notes">
          <h2 className="px-2.5 pb-1 text-xs font-medium text-muted">Pinned</h2>
          {pinned.map((n) => (
            <NavLink key={n.id} to={`/notes/${n.id}`} onClick={onNavigate} className={({ isActive }) => `${linkBase} ${isActive ? 'bg-selected' : 'hover:bg-hover'}`}>
              {n.favorite ? <Star size={16} strokeWidth={1.6} aria-hidden="true" className="text-faint" /> : <Pin size={16} strokeWidth={1.6} aria-hidden="true" className="text-faint" />}
              <span className="truncate">{n.title || 'Untitled'}</span>
            </NavLink>
          ))}
        </section>
      )}

      <div className={`mt-auto pt-3 ${collapsed ? 'flex flex-col items-center gap-2' : 'space-y-2'}`}>
        <NavLink to="/settings" onClick={onNavigate} title={collapsed ? 'Settings' : undefined} aria-label={collapsed ? 'Settings' : undefined} className={({ isActive }) => `${collapsed ? 'flex h-10 w-10 items-center justify-center rounded-lg transition-colors' : linkBase} ${isActive ? 'bg-selected font-medium' : 'hover:bg-hover'}`}>
          <Settings size={collapsed ? 19 : 18} strokeWidth={1.7} aria-hidden="true" className="text-muted" />
          {!collapsed && 'Settings'}
        </NavLink>
        <div className={`flex items-center ${collapsed ? 'flex-col gap-2 pt-2' : 'gap-2 border-t border-line px-1.5 pt-2.5'}`}>
          <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-md bg-blush-strong text-xs font-semibold text-blush-ink">
            {(ws.profile.name || session?.name || 'U').charAt(0).toUpperCase()}
          </span>
          {!collapsed && <span className="min-w-0 flex-1 truncate text-sm">{ws.profile.name || session?.name}</span>}
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => {
              void signOut() // the tab is signed out immediately; revoking the session finishes in the background
              navigate('/', { replace: true }) // straight to the public landing page, no waiting on the network
            }}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
