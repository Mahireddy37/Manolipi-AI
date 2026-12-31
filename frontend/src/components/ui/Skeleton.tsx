/** Quiet placeholder bars for one section of a page. They stay invisible for a moment, so a fast load never flashes them. */
export function Skeleton({ rows = 3, className = 'p-5' }: { rows?: number; className?: string }) {
  return (
    <div role="status" className={`skeleton space-y-4 ${className}`}>
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="flex items-center gap-3">
          <span className="h-8 w-8 shrink-0 rounded-lg bg-hover" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 rounded bg-hover" style={{ width: `${70 - i * 12}%` }} />
            <span className="block h-2.5 w-1/4 rounded bg-hover" />
          </span>
        </div>
      ))}
    </div>
  )
}

/** The same for a whole page, inside the shell, while its code loads. */
export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-8 md:px-12 md:py-10">
      <div aria-hidden="true" className="skeleton mb-8 space-y-2"><span className="block h-7 w-56 rounded bg-hover" /><span className="block h-3 w-72 rounded bg-hover" /></div>
      <div className="rounded-xl border border-transparent"><Skeleton rows={4} /></div>
    </div>
  )
}
