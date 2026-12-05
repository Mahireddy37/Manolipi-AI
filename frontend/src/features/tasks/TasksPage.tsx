import { useMemo, useState } from 'react'
import { NavLink, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Plus } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { EmptyState, PageHeader } from '../../components/ui/Display'
import { useNow, useWorkspace } from '../../data/hooks'
import { isOverdue, tasksForView, type TaskView } from '../../data/selectors'
import type { Task, TaskStatus } from '../../data/types'
import { todayIn } from '../../data/time'
import { TaskFormDialog } from './TaskFormDialog'
import { TaskRow, dueLabel } from './TaskRow'
import { PriorityBadge, STATUS_LABEL } from './taskMeta'
import { useTaskStatusChange } from './useTaskToggle'

const VIEWS: { key: TaskView; label: string; empty: string }[] = [
  { key: 'today', label: 'Today', empty: 'Nothing due today.' },
  { key: 'upcoming', label: 'Upcoming', empty: 'No upcoming tasks with a due date.' },
  { key: 'overdue', label: 'Overdue', empty: 'No overdue tasks. Nice work.' },
  { key: 'completed', label: 'Completed', empty: 'No completed tasks yet.' },
  { key: 'board', label: 'Kanban', empty: '' },
  { key: 'all', label: 'All', empty: 'No tasks yet. Create one to get started.' },
]

export function TasksPage() {
  const { view = 'today' } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const ws = useWorkspace()
  const now = useNow()
  const [creating, setCreating] = useState(false)
  const { change, toggle, dialog } = useTaskStatusChange()
  const current = VIEWS.find((v) => v.key === view)
  const openId = params.get('task')
  const openTask = openId ? ws.tasks.find((t) => t.id === openId) ?? null : null

  const tz = ws.profile.timezone
  const list = useMemo(() => (current ? tasksForView(ws.tasks, current.key, tz, now) : []), [ws.tasks, current, tz, now])
  const counts = useMemo(
    () => Object.fromEntries(VIEWS.map((v) => [v.key, v.key === 'board' ? ws.tasks.length : tasksForView(ws.tasks, v.key, tz, now).length])) as Record<TaskView, number>,
    [ws.tasks, tz, now],
  )

  if (!current) return <Navigate to="/tasks/today" replace />
  const open = (t: Task) => setParams({ task: t.id }, { replace: false })
  const closeDrawer = () => {
    const p = new URLSearchParams(params)
    p.delete('task')
    setParams(p, { replace: true })
  }

  return (
    <Page wide>
      <PageHeader title="Tasks" subtitle="Your commitments, linked back to the notes they came from." actions={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>New task</Button>} />

      <nav aria-label="Task views" className="mb-4 flex flex-wrap gap-1 border-b border-line pb-2">
        {VIEWS.map((v) => (
          <NavLink key={v.key} to={`/tasks/${v.key}`} className={({ isActive }) => `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-selected font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}>
            {v.label} <span className="ml-1 text-xs text-muted">{counts[v.key]}</span>
          </NavLink>
        ))}
      </nav>

      {current.key === 'board' ? (
        <Board tasks={ws.tasks} now={now} onMove={change} onOpen={open} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-line"><EmptyState icon={<CheckCircle2 size={24} />} message={current.empty} action={current.key !== 'completed' && current.key !== 'overdue' ? <Button variant="primary" onClick={() => setCreating(true)}>New task</Button> : undefined} /></div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {list.map((t) => <TaskRow key={t.id} task={t} now={now} onToggle={toggle} onOpen={open} />)}
        </ul>
      )}

      <TaskFormDialog open={creating} onClose={() => setCreating(false)} draft={{ dueDate: current.key === 'today' ? todayIn(tz) : undefined }} offerReminder onCreated={(t) => navigate(`/tasks/${current.key}?task=${t.id}`)} />
      <TaskFormDialog open={!!openTask} task={openTask} onClose={closeDrawer} />
      {dialog}
    </Page>
  )
}

function Board({ tasks, now, onMove, onOpen }: { tasks: Task[]; now: number; onMove: (t: Task, s: TaskStatus) => void; onOpen: (t: Task) => void }) {
  const [dragId, setDragId] = useState<string | null>(null)
  const cols = Object.keys(STATUS_LABEL) as TaskStatus[]
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {cols.map((c) => {
        const items = tasks.filter((t) => t.status === c)
        return (
          <section
            key={c}
            aria-label={`${STATUS_LABEL[c]} column`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              const t = tasks.find((x) => x.id === dragId)
              if (t) onMove(t, c)
              setDragId(null)
            }}
            className="rounded-xl border border-line bg-surface2 p-2"
          >
            <h2 className="flex items-center justify-between px-2 py-1.5 text-sm font-medium">{STATUS_LABEL[c]}<span className="text-xs text-muted">{items.length}</span></h2>
            <ul className="space-y-2">
              {items.map((t) => (
                <li key={t.id} draggable onDragStart={() => setDragId(t.id)} className="rounded-lg border border-line bg-surface p-2.5 shadow-sm">
                  <button type="button" onClick={() => onOpen(t)} className="block w-full cursor-pointer text-left">
                    <span className={`block text-sm ${t.status === 'completed' ? 'text-faint line-through' : ''}`}>{t.title}</span>
                    <span className={`mt-1 block text-xs ${isOverdue(t, now) ? 'text-danger' : 'text-muted'}`}>{dueLabel(t) ?? 'No due date'}</span>
                  </button>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <PriorityBadge priority={t.priority} />
                    <select aria-label={`Move “${t.title}” to`} value={t.status} onChange={(e) => onMove(t, e.target.value as TaskStatus)} className="rounded border border-line bg-surface px-1 py-0.5 text-xs text-ink">
                      {cols.map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
                    </select>
                  </div>
                </li>
              ))}
              {items.length === 0 && <li className="px-2 py-6 text-center text-xs text-muted">Drop a task here</li>}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
