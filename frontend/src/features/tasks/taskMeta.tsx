import { Badge } from '../../components/ui/Display'
import type { Priority, TaskStatus } from '../../data/types'

export const STATUS_LABEL: Record<TaskStatus, string> = { backlog: 'Backlog', in_progress: 'In progress', completed: 'Completed' }
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' }

export function PriorityBadge({ priority }: { priority: Priority }) {
  const tone = priority === 'high' ? 'red' : priority === 'medium' ? 'amber' : 'neutral'
  return <Badge tone={tone}>{PRIORITY_LABEL[priority]}</Badge>
}
