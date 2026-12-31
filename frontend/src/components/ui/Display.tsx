import type { ReactNode } from 'react'
import { useFirstLoad } from '../../lib/workspaceSync'
import { Skeleton } from './Skeleton'

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-ink">{icon}{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Section label + bordered panel — the dashboard pattern from the reference screenshot. */
export function Panel({ title, icon, actions, children, className = '' }: { title: string; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className} aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h2 className="flex items-center gap-2 text-sm font-medium text-muted">{icon}{title}</h2>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </div>
      <div className="rounded-xl border border-line bg-surface">{children}</div>
    </section>
  )
}

/**
 * "Nothing here" for a section. While the account's data is loading for the first time in this browser nobody knows yet whether
 * it is empty, so it shows a skeleton instead (`always` is for messages that do not depend on the data).
 */
export function EmptyState({ icon, message, action, compact, always }: { icon: ReactNode; message: string; action?: ReactNode; compact?: boolean; always?: boolean }) {
  if (useFirstLoad() && !always) return <Skeleton rows={compact ? 2 : 4} />
  return (
    <div className={`flex flex-col items-center justify-center text-center ${compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14'}`}>
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blush text-blush-ink" aria-hidden="true">{icon}</div>
      <p className="max-w-sm text-sm text-muted">{message}</p>
      {action}
    </div>
  )
}

type Tone = 'neutral' | 'blush' | 'blue' | 'green' | 'amber' | 'red'
const tones: Record<Tone, string> = {
  neutral: 'bg-selected text-ink',
  blush: 'bg-blush text-blush-ink border border-blush-strong',
  blue: 'bg-primary-soft text-primary',
  green: 'bg-success-soft text-success',
  amber: 'bg-warning-soft text-warning',
  red: 'bg-danger-soft text-danger',
}
export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: Tone; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>
}

export function Banner({ tone = 'blush', children }: { tone?: 'blush' | 'blue' | 'amber' | 'red'; children: ReactNode }) {
  const t = { blush: 'bg-blush text-blush-ink border-blush-strong', blue: 'bg-primary-soft text-ink border-line', amber: 'bg-warning-soft text-ink border-line', red: 'bg-danger-soft text-ink border-line' }[tone]
  return <div role="note" className={`rounded-lg border px-3 py-2 text-sm ${t}`}>{children}</div>
}

/** Splits `text` on a query and wraps matches in <mark>. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return <>{text}</>
  const re = new RegExp(`(${terms.join('|')})`, 'gi')
  const parts = text.split(re)
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1 ? <mark key={i} className="hl">{p}</mark> : <span key={i}>{p}</span>))}
    </>
  )
}
