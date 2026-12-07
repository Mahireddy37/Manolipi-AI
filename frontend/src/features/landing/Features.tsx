import { useState, type ReactNode } from 'react'
import { Bell, CalendarDays, CheckSquare, FileText, LayoutDashboard, Plus, Search, Sparkles, Zap } from 'lucide-react'
import { Reveal, SectionHead } from './Reveal'
import { Box } from './ProductPreview'

// Small interactive demos with invented sample data. Nothing here touches a real workspace.

function NotesDemo() {
  const [pinned, setPinned] = useState(false)
  return (
    <div className="space-y-1.5 text-xs">
      <div className="rounded-lg bg-surface p-2.5">
        <p className="font-medium">Roadmap ideas</p>
        <p className="mt-0.5 text-muted">Shorter onboarding, weekly review, tags for…</p>
      </div>
      <button type="button" onClick={() => setPinned((p) => !p)} aria-pressed={pinned} className="cursor-pointer rounded-md bg-blush px-2 py-1 text-blush-ink transition-transform hover:scale-[1.03]">
        {pinned ? 'Pinned ✓' : 'Pin this note'}
      </button>
    </div>
  )
}

function AssistantDemo() {
  const qs = ['What is due today?', 'Summarize my notes']
  const [i, setI] = useState(0)
  const a = ['2 tasks are due today: Send invoice and Review pull requests.', 'You have 3 recent notes, mostly about the launch plan and client feedback.']
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {qs.map((q, n) => <button key={q} type="button" onClick={() => setI(n)} aria-pressed={i === n} className={`cursor-pointer rounded-full px-2.5 py-1 transition-colors ${i === n ? 'bg-primary text-white' : 'bg-surface text-muted hover:text-ink'}`}>{q}</button>)}
      </div>
      <p key={i} className="lp-pop rounded-xl bg-surface p-2.5 text-ink">{a[i]} <span className="text-muted">(sample)</span></p>
    </div>
  )
}

function TasksDemo() {
  const [done, setDone] = useState([true, false, false])
  return (
    <ul className="space-y-1 text-xs">
      {['Send invoice', 'Plan sprint', 'Book flights'].map((t, i) => (
        <li key={t}>
          <button type="button" role="checkbox" aria-checked={done[i]} onClick={() => setDone((d) => d.map((v, n) => (n === i ? !v : v)))} className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-hover">
            <Box done={done[i]!} /><span className="lp-strike" data-done={done[i]}>{t}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function ReminderDemo() {
  const [snoozed, setSnoozed] = useState(false)
  return (
    <div className="flex items-center gap-2 rounded-xl bg-surface p-2.5 text-xs">
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-warning-soft text-warning"><Bell size={14} /></span>
      <div className="min-w-0 flex-1"><p className="truncate font-medium">Submit expense report</p><p className="text-muted">{snoozed ? 'Snoozed · 15 min' : 'Due 4:30 PM'}</p></div>
      <button type="button" onClick={() => setSnoozed((s) => !s)} className="cursor-pointer rounded-md bg-surface2 px-2 py-1 hover:bg-hover">{snoozed ? 'Undo' : 'Snooze'}</button>
    </div>
  )
}

function CalendarDemo() {
  const [sel, setSel] = useState(10)
  const days = Array.from({ length: 14 }, (_, i) => i + 4)
  const marked = new Set([6, 10, 13])
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
        {days.map((d) => (
          <button key={d} type="button" aria-pressed={sel === d} aria-label={`Day ${d}`} onClick={() => setSel(d)} className={`relative h-6 cursor-pointer rounded-md transition-colors ${sel === d ? 'bg-primary text-white' : 'hover:bg-hover'}`}>
            {d}{marked.has(d) && sel !== d && <span className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-primary" />}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">{marked.has(sel) ? 'Team sync · 11:00 AM' : 'No events'}</p>
    </div>
  )
}

function SearchDemo() {
  const [q, setQ] = useState('')
  const all = ['Roadmap ideas', 'Client feedback summary', 'Send invoice', 'Plan sprint']
  const hits = all.filter((x) => x.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="text-xs">
      <label className="sr-only" htmlFor="lp-search-demo">Try a search</label>
      <input id="lp-search-demo" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try “invoice”" className="h-8 w-full rounded-lg bg-surface px-2.5 outline-none placeholder:text-muted" />
      <ul className="mt-1.5 space-y-0.5 text-muted">{hits.slice(0, 3).map((h) => <li key={h} className="truncate px-1">{h}</li>)}{!hits.length && <li className="px-1">No matches</li>}</ul>
    </div>
  )
}

function CaptureDemo() {
  const [v, setV] = useState('')
  const [items, setItems] = useState<string[]>(['Buy printer paper'])
  const add = () => { const t = v.trim(); if (!t) return; setItems((a) => [t, ...a].slice(0, 3)); setV('') }
  return (
    <div className="text-xs">
      <form onSubmit={(e) => { e.preventDefault(); add() }} className="flex gap-1.5">
        <label className="sr-only" htmlFor="lp-capture-demo">Capture a thought</label>
        <input id="lp-capture-demo" value={v} onChange={(e) => setV(e.target.value)} placeholder="Capture a thought…" className="h-8 min-w-0 flex-1 rounded-lg bg-surface px-2.5 outline-none placeholder:text-muted" />
        <button type="submit" aria-label="Save thought" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-primary text-white hover:bg-primary-hover"><Plus size={14} /></button>
      </form>
      <ul className="mt-1.5 space-y-0.5 text-muted">{items.map((t, i) => <li key={t + i} className="lp-pop truncate px-1">• {t}</li>)}</ul>
    </div>
  )
}

function DashboardDemo() {
  return (
    <div className="grid grid-cols-3 gap-1.5 text-center">
      {[['3', 'Tasks'], ['2', 'Events'], ['5', 'Notes']].map(([n, l]) => (
        <div key={l} className="rounded-lg bg-surface py-2"><p className="text-lg font-semibold leading-none">{n}</p><p className="mt-1 text-[11px] text-muted">{l}</p></div>
      ))}
    </div>
  )
}

interface Feature { title: string; text: string; icon: ReactNode; demo: ReactNode; span: string }
const FEATURES: Feature[] = [
  { title: 'Smart Notes', text: 'Capture ideas, organize information, and manage personal and professional notes.', icon: <FileText size={18} />, demo: <NotesDemo />, span: 'lg:col-span-2' },
  { title: 'AI Assistant', text: 'Interact naturally with your workspace and retrieve relevant information from your notes, tasks, events, and reminders.', icon: <Sparkles size={18} />, demo: <AssistantDemo />, span: 'lg:col-span-2' },
  { title: 'Task Management', text: 'Create, prioritize, organize, and track daily activities.', icon: <CheckSquare size={18} />, demo: <TasksDemo />, span: 'lg:col-span-2' },
  { title: 'Smart Reminders', text: 'Stay informed about upcoming deadlines and important activities.', icon: <Bell size={18} />, demo: <ReminderDemo />, span: 'lg:col-span-2' },
  { title: 'Personal Calendar', text: 'Manage events, meetings, and daily schedules in one place.', icon: <CalendarDays size={18} />, demo: <CalendarDemo />, span: 'lg:col-span-2' },
  { title: 'Intelligent Search', text: 'Quickly discover relevant information across your workspace.', icon: <Search size={18} />, demo: <SearchDemo />, span: 'lg:col-span-2' },
  { title: 'Quick Capture', text: 'Instantly capture thoughts and ideas without interrupting your workflow.', icon: <Zap size={18} />, demo: <CaptureDemo />, span: 'lg:col-span-3' },
  { title: 'Unified Dashboard', text: 'View important activities, pending tasks, upcoming events, and recent notes from one centralized workspace.', icon: <LayoutDashboard size={18} />, demo: <DashboardDemo />, span: 'lg:col-span-3' },
]

export function Features() {
  return (
    <section id="features" aria-label="Features" className="bg-sidebar px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHead eyebrow="Features" title="Everything you need. One intelligent workspace.">
          Spend less time switching between applications and more time focusing on what matters.
        </SectionHead>
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 3) * 70} className={`${f.span} flex`}>
              <article className="group flex w-full flex-col rounded-2xl bg-bg p-5 shadow-[0_1px_2px_rgba(0,0,0,.04)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_14px_36px_-12px_rgba(0,0,0,.18)]">
                <span className="mb-4 flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary transition-transform duration-300 group-hover:scale-110" aria-hidden="true">{f.icon}</span>
                <h3 className="text-base font-semibold">{f.title}</h3>
                <p className="mb-4 mt-1.5 text-sm text-muted">{f.text}</p>
                <div className="mt-auto rounded-xl bg-surface2 p-3">{f.demo}</div>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-center text-xs text-muted">Interactive previews use sample data.</p>
      </div>
    </section>
  )
}
