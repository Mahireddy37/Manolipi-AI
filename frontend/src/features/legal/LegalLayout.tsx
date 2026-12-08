import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Logo } from '../../components/layout/Logo'
import { LandingFooter } from '../landing/LandingFooter'
import '../landing/landing.css'

export interface LegalSection { id: string; title: string; body: ReactNode }

/**
 * Shared frame for the public legal pages. Static content only: no auth, backend or realtime connection. The page is
 * prerendered at build time (scripts/prerender.mjs), so it paints straight from the CDN.
 */
export function LegalLayout({ title, description, effective, updated, intro, sections }: {
  title: string; description: string; effective: string; updated: string; intro?: ReactNode; sections: LegalSection[]
}) {
  // Opened from a link further down another page (e.g. the landing footer): start at the top, unless a section was linked.
  useLayoutEffect(() => { if (!window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' }) }, [])

  useEffect(() => {
    const prev = document.title
    document.title = `${title} · Manolipi`
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    const prevDesc = meta?.content
    if (meta) meta.content = description
    return () => { document.title = prev; if (meta && prevDesc !== undefined) meta.content = prevDesc }
  }, [title, description])

  return (
    <div className="lp-root min-h-screen bg-bg text-ink">
      <a href="#legal-main" className="sr-only-focusable fixed left-3 top-3 z-50 rounded-md bg-primary px-3 py-1.5 text-sm text-white">Skip to content</a>
      <header className="border-b border-line bg-bg/80 backdrop-blur-md">
        <nav aria-label="Main" className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2 rounded-md" aria-label="Manolipi home">
            <Logo size={28} /><span className="text-base font-semibold tracking-tight">Manolipi</span>
          </Link>
          <Link to="/" className="inline-flex items-center gap-1.5 rounded-lg bg-surface2 px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-hover">
            <ArrowLeft size={15} aria-hidden="true" />Back to Home
          </Link>
        </nav>
      </header>
      <main id="legal-main" className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-3 text-sm text-muted">Effective date: {effective} · Last updated: {updated}</p>
        {intro && <div className="legal-prose mt-6">{intro}</div>}
        <nav aria-label="Contents" className="mt-8 rounded-2xl bg-surface2 p-5">
          <p className="mb-3 text-sm font-semibold">Contents</p>
          <ol className="grid list-decimal gap-x-8 gap-y-1.5 pl-5 text-sm sm:grid-cols-2">
            {sections.map((s) => <li key={s.id}><a href={`#${s.id}`} className="text-muted hover:text-ink">{s.title}</a></li>)}
          </ol>
        </nav>
        <div className="mt-10 space-y-10">
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-6">
              <h2 id={`${s.id}-h`} className="text-xl font-semibold tracking-tight">{i + 1}. {s.title}</h2>
              <div className="legal-prose mt-3">{s.body}</div>
            </section>
          ))}
        </div>
        <div className="mt-14">
          <Link to="/" className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90">
            <ArrowLeft size={15} aria-hidden="true" />Back to Home
          </Link>
        </div>
      </main>
      <LandingFooter />
    </div>
  )
}
