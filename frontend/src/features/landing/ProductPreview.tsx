import { useEffect, useState, type ReactNode } from 'react'
import { Bell, CalendarDays, CheckSquare, FileText, Folder, Home, Plus, Sparkles } from 'lucide-react'
import { Reveal } from './Reveal'
import { prefersReducedMotion, useOnScreen, useStepper, useTyped } from './hooks'

// Everything in this file is invented sample content. It is never read from, and never reflects, any real workspace.
type Tab = 'dashboard' | 'notes' | 'tasks' | 'calendar' | 'reminders' | 'assistant'
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Home size={15} /> },
  { id: 'notes', label: 'Notes', icon: <FileText size={15} /> },
  { id: 'tasks', label: 'Tasks', icon: <CheckSquare size={15} /> },
  { id: 'calendar', label: 'Calendar', icon: <CalendarDays size={15} /> },
  { id: 'reminders', label: 'Reminders', icon: <Bell size={15} /> },
  { id: 'assistant', label: 'AI Assistant', icon: <Sparkles size={15} /> },
]

export const Box = ({ done }: { done: boolean }) => (
  <span className={`lp-check flex h-4 w-4 shrink-0 items-center justify-center rounded border ${done ? 'border-primary bg-primary text-white' : 'border-line-strong'}`}>
    {done && <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5.2 4.2 7.4 8 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
  </span>
)
const Task = ({ title, meta, done }: { title: string; meta?: string; done?: boolean }) => (
  <li className="flex items-center gap-2.5 py-2 text-sm">
    <Box done={!!done} />
    <span className="lp-strike min-w-0 flex-1 truncate" data-done={!!done}>{title}</span>
    {meta && <span className="shrink-0 text-xs text-muted">{meta}</span>}
  </li>
)
const Card = ({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) => (
  <div className={`rounded-xl bg-surface p-4 shadow-[0_0_0_1px_var(--border)] ${className}`}>
    <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{title}</h3>
    {children}
  </div>
)

function DashboardView({ active }: { active: boolean }) {
  const [step] = useStepper(4, 1800, active)
  const text = 'Draft launch checklist and share with the team'
  const { shown } = useTyped(text, step === 1 || step === 2, 22)
  const typing = step === 1 || step === 2
  return (
    <div className="grid gap-3 md:grid-cols-5">
      <Card title="Quick Capture" className="md:col-span-5">
        <div className="flex items-center gap-2">
          <div className={`min-h-9 flex-1 rounded-lg bg-surface2 px-3 py-2 text-sm ${step === 1 ? 'lp-caret' : ''}`}>
            {typing ? shown : <span className="text-muted">Capture a thought…</span>}
          </div>
          <span className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3 text-sm font-medium text-white"><Plus size={14} />Save</span>
        </div>
        {step === 3 && <p className="lp-pop mt-2 text-xs text-success">Saved to Notes (sample data)</p>}
      </Card>
      <Card title="Today's schedule" className="md:col-span-3">
        <ul className="divide-y divide-line">
          {[['9:30 AM', 'Planning session'], ['1:00 PM', 'Lunch with Priya'], ['4:30 PM', 'Review the Q3 draft']].map(([t, n]) => (
            <li key={t} className="flex items-center gap-3 py-2 text-sm"><span className="w-16 shrink-0 text-xs text-muted">{t}</span><span className="h-5 w-0.5 rounded bg-primary" aria-hidden="true" />{n}</li>
          ))}
        </ul>
      </Card>
      <Card title="Pending tasks" className="md:col-span-2">
        <ul className="divide-y divide-line">
          <Task title="Send invoice" meta="Today" done={step >= 2} />
          <Task title="Book flights" meta="Fri" />
          <Task title="Plan sprint" meta="Mon" />
        </ul>
      </Card>
    </div>
  )
}

function NotesView({ active }: { active: boolean }) {
  const [step] = useStepper(3, 2200, active)
  return (
    <div className="grid gap-3 md:grid-cols-5">
      <Card title="Folders" className="md:col-span-2">
        <ul className="space-y-0.5 text-sm">
          {[['Work', 12], ['Personal', 8], ['Ideas', 5]].map(([n, c], i) => (
            <li key={n} className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${i === 0 ? 'bg-selected' : ''}`}><Folder size={14} className="text-muted" />{n}<span className="ml-auto text-xs text-muted">{c}</span></li>
          ))}
        </ul>
      </Card>
      <Card title="Work" className="md:col-span-3">
        <ul className="divide-y divide-line text-sm">
          {step >= 1 && <li key="new" className="lp-pop flex items-center gap-2 py-2"><FileText size={14} className="text-blush-ink" /><span className="font-medium">Launch retro notes</span><span className="ml-auto rounded bg-success-soft px-1.5 py-0.5 text-[11px] text-success">New</span></li>}
          <li className="flex items-center gap-2 py-2"><FileText size={14} className="text-muted" />Roadmap ideas<span className="ml-auto text-xs text-muted">Yesterday</span></li>
          <li className="flex items-center gap-2 py-2"><FileText size={14} className="text-muted" />Meeting notes: planning<span className="ml-auto text-xs text-muted">Mon</span></li>
          <li className="flex items-center gap-2 py-2"><FileText size={14} className="text-muted" />Client feedback summary<span className="ml-auto text-xs text-muted">Last week</span></li>
        </ul>
      </Card>
    </div>
  )
}

function TasksView({ active }: { active: boolean }) {
  const [step] = useStepper(5, 1500, active)
  const items: [string, string, string][] = [
    ['Review pull requests', 'High', 'bg-danger-soft text-danger'],
    ['Prepare weekly report', 'Medium', 'bg-warning-soft text-ink'],
    ['Reply to the design team', 'Medium', 'bg-warning-soft text-ink'],
    ['Water the plants', 'Low', 'bg-selected text-muted'],
  ]
  return (
    <Card title="Today">
      <ul className="divide-y divide-line">
        {items.map(([t, p, cls], i) => (
          <li key={t} className="flex items-center gap-2.5 py-2.5 text-sm">
            <Box done={step > i} /><span className="lp-strike min-w-0 flex-1 truncate" data-done={step > i}>{t}</span>
            <span className={`rounded px-1.5 py-0.5 text-[11px] ${cls}`}>{p}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function CalendarView() {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  const ev: [string, string][][] = [
    [['Planning', 'bg-primary-soft text-primary']],
    [['Design review', 'bg-blush text-blush-ink'], ['1:1', 'bg-primary-soft text-primary']],
    [],
    [['Team sync', 'bg-primary-soft text-primary']],
    [['Festival', 'bg-festival-soft text-festival']],
  ]
  return (
    <Card title="This week">
      <div className="grid grid-cols-5 gap-2">
        {days.map((d, i) => (
          <div key={d} className="min-h-28 rounded-lg bg-surface2 p-2">
            <p className={`mb-1.5 text-xs ${i === 1 ? 'font-semibold text-primary' : 'text-muted'}`}>{d} {i + 8}</p>
            <div className="space-y-1">{ev[i]!.map(([n, c]) => <p key={n} className={`truncate rounded px-1.5 py-1 text-[11px] ${c}`}>{n}</p>)}</div>
          </div>
        ))}
      </div>
    </Card>
  )
}

function RemindersView({ active }: { active: boolean }) {
  const [step] = useStepper(3, 2400, active)
  return (
    <div className="relative pb-4">
      <Card title="Upcoming reminders">
        <ul className="divide-y divide-line text-sm">
          {[['Submit expense report', 'Today · 4:30 PM'], ['Call the dentist', 'Tomorrow · 10:00 AM'], ['Renew passport', 'Fri · 9:00 AM']].map(([n, w]) => (
            <li key={n} className="flex items-center gap-2.5 py-2.5"><Bell size={14} className="text-muted" />{n}<span className="ml-auto text-xs text-muted">{w}</span></li>
          ))}
        </ul>
      </Card>
      {step >= 1 && (
        <div key="toast" className="lp-pop absolute bottom-0 right-3 flex items-center gap-2 rounded-xl bg-ink px-3.5 py-2.5 text-xs text-bg shadow-xl">
          <Bell size={14} />Reminder: Submit expense report
        </div>
      )}
    </div>
  )
}

function AssistantView({ active }: { active: boolean }) {
  const [step] = useStepper(3, 2600, active)
  const answer = 'You have 2 tasks due today: Send invoice and Review pull requests. Your next event is Review the Q3 draft at 4:30 PM.'
  const { shown } = useTyped(answer, step >= 1, 14)
  return (
    <Card title="AI Assistant · sample conversation">
      <div className="space-y-3 text-sm">
        <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-white">What are my pending tasks today?</p>
        {step >= 1 && (
          <div key="a" className="lp-pop flex gap-2.5">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blush text-blush-ink"><Sparkles size={13} /></span>
            <p className="max-w-[85%] rounded-2xl rounded-tl-md bg-surface2 px-3.5 py-2">{shown}{shown.length < answer.length && <span className="lp-caret" />}</p>
          </div>
        )}
      </div>
    </Card>
  )
}

export function ProductPreview() {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [auto, setAuto] = useState(() => !prefersReducedMotion())
  const [ref, onScreen] = useOnScreen<HTMLDivElement>()

  // Cycle through the views until the visitor picks one themselves.
  useEffect(() => {
    if (!auto || !onScreen) return
    const id = window.setInterval(() => setTab((t) => TABS[(TABS.findIndex((x) => x.id === t) + 1) % TABS.length]!.id), 7000)
    return () => window.clearInterval(id)
  }, [auto, onScreen])

  const pick = (t: Tab) => { setAuto(false); setTab(t) }
  const view = {
    dashboard: <DashboardView active={onScreen} />, notes: <NotesView active={onScreen} />, tasks: <TasksView active={onScreen} />,
    calendar: <CalendarView />, reminders: <RemindersView active={onScreen} />, assistant: <AssistantView active={onScreen} />,
  }[tab]

  return (
    <section id="preview" aria-label="Product preview" className="relative px-4 pb-20 sm:px-6 sm:pb-28">
      <Reveal className="mx-auto max-w-5xl">
        <div ref={ref} className="overflow-hidden rounded-2xl bg-sidebar shadow-[0_30px_80px_-20px_rgba(0,0,0,.25),0_0_0_1px_var(--border)]">
          <div className="flex items-center gap-1.5 px-4 py-3" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" /><span className="h-2.5 w-2.5 rounded-full bg-line-strong" /><span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="mx-auto rounded-md bg-surface2 px-3 py-0.5 text-[11px] text-muted">Preview · sample data only</span>
          </div>
          <div className="md:flex">
            <div role="tablist" aria-label="Product areas" className="flex gap-1 overflow-x-auto px-3 pb-2 md:w-52 md:shrink-0 md:flex-col md:overflow-visible md:pb-6 md:pt-1">
              {TABS.map((t) => (
                <button
                  key={t.id} type="button" role="tab" id={`pv-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="pv-panel" tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => pick(t.id)}
                  onKeyDown={(e) => {
                    const i = TABS.findIndex((x) => x.id === t.id)
                    const n = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : null
                    if (n === null) return
                    e.preventDefault()
                    const next = TABS[(n + TABS.length) % TABS.length]!
                    pick(next.id)
                    document.getElementById(`pv-tab-${next.id}`)?.focus()
                  }}
                  className={`flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-sm transition-colors ${tab === t.id ? 'bg-selected font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}
                >
                  {t.icon}{t.label}
                </button>
              ))}
            </div>
            <div id="pv-panel" role="tabpanel" aria-labelledby={`pv-tab-${tab}`} className="min-h-[21rem] flex-1 bg-bg p-4 sm:p-5 md:rounded-tl-xl">
              <div key={tab} className="lp-pop">{view}</div>
            </div>
          </div>
        </div>
        <p className="mt-4 text-center text-xs text-muted">An illustration of the app using made-up sample data. It never shows anyone's real notes, tasks or reminders.</p>
      </Reveal>
    </section>
  )
}
