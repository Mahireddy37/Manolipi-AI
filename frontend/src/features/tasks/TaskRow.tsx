import { Link } from 'react-router-dom'
import { Calendar, Link2 } from 'lucide-react'
import { Badge } from '../../components/ui/Display'
import { isOverdue, noteLink } from '../../data/selectors'
import { formatDate, formatTime } from '../../data/time'
import type { Task } from '../../data/types'
import { PriorityBadge } from './taskMeta'

export function dueLabel(t: Task): string | null {
  if (!t.dueDate) return null
  return `${formatDate(t.dueDate)}${t.dueTime ? ` · ${formatTime(t.dueTime)}` : ''}`
}

export function TaskRow({ task, now, onToggle, onOpen, compact }: { task: Task; now: number; onToggle: (t: Task) => void; onOpen: (t: Task) => void; compact?: boolean }) {
  const done = task.status === 'completed'
  const overdue = isOverdue(task, now)
  const subDone = task.subtasks.filter((s) => s.done).length
  return (
    <li className={`group flex items-center gap-3 ${compact ? 'px-3 py-2' : 'px-4 py-2.5'} hover:bg-hover`}>
      <input
        type="checkbox"
        checked={done}
        onChange={() => onToggle(task)}
        aria-label={done ? `Reopen task: ${task.title}` : `Complete task: ${task.title}`}
        className="h-4.5 w-4.5 shrink-0 cursor-pointer accent-[var(--primary)]"
      />
      <button type="button" onClick={() => onOpen(task)} className="min-w-0 flex-1 cursor-pointer text-left">
        <span className={`block truncate text-sm ${done ? 'text-faint line-through' : 'text-ink'}`}>{task.title}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          {dueLabel(task) && (
            <span className={`inline-flex items-center gap-1 ${overdue ? 'font-medium text-danger' : ''}`}>
              <Calendar size={12} aria-hidden="true" />{overdue && 'Overdue · '}{dueLabel(task)}
            </span>
          )}
          {task.subtasks.length > 0 && <span>{subDone}/{task.subtasks.length} subtasks</span>}
          {task.tags.map((t) => <span key={t}>#{t}</span>)}
        </span>
      </button>
      {task.noteId && (
        <Link to={noteLink(task.noteId, task.sourceBlockId)} aria-label={`Open source note for ${task.title}`} title="Open source note" className="rounded p-1 text-muted hover:bg-selected hover:text-ink">
          <Link2 size={15} />
        </Link>
      )}
      {!compact && <PriorityBadge priority={task.priority} />}
      {overdue && compact && <Badge tone="red">Overdue</Badge>}
    </li>
  )
}
