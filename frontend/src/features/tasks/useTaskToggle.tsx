import { useState, type ReactNode } from 'react'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { pausedReminderCount, setTaskStatus } from '../../data/repository'
import type { Task, TaskStatus } from '../../data/types'

/**
 * Complete / reopen / move a task. Reopening a task whose reminders were paused asks whether to restore them.
 * Render `dialog` once in the page.
 */
export function useTaskStatusChange(): { change: (task: Task, status: TaskStatus) => void; toggle: (task: Task) => void; dialog: ReactNode } {
  const [pending, setPending] = useState<{ task: Task; status: TaskStatus; count: number } | null>(null)

  const change = (task: Task, status: TaskStatus) => {
    if (task.status === status) return
    if (task.status === 'completed' && status !== 'completed') {
      const count = pausedReminderCount(task.id)
      if (count > 0) return setPending({ task, status, count })
    }
    setTaskStatus(task.id, status)
  }
  const toggle = (task: Task) => change(task, task.status === 'completed' ? 'backlog' : 'completed')

  const dialog = (
    <ConfirmDialog
      open={!!pending}
      title="Restore this task's reminders?"
      message={pending ? `“${pending.task.title}” has ${pending.count} reminder(s) that were paused when it was completed. Turn them back on?` : ''}
      confirmLabel="Restore reminders"
      cancelLabel="Reopen without reminders"
      onCancel={() => {
        if (pending) setTaskStatus(pending.task.id, pending.status, { restoreReminders: false })
        setPending(null)
      }}
      onConfirm={() => {
        if (pending) setTaskStatus(pending.task.id, pending.status, { restoreReminders: true })
        setPending(null)
      }}
    />
  )
  return { change, toggle, dialog }
}
