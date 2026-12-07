import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Reveal } from './Reveal'

export function FinalCta() {
  return (
    <section aria-label="Get started" className="relative overflow-hidden px-4 py-24 sm:px-6 sm:py-32">
      <div className="lp-glow pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="lp-drift pointer-events-none absolute left-1/2 top-10 h-64 w-64 -translate-x-1/2 rounded-full bg-blush opacity-60 blur-3xl" aria-hidden="true" />
      <Reveal className="relative mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-5xl">A clearer mind starts with MindFlow.</h2>
        <p className="mx-auto mt-5 max-w-lg text-base text-muted sm:text-lg">Organize your thoughts, simplify your workflow, and make every day more productive.</p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link to="/register" className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-6 text-base font-medium text-white transition-all hover:bg-primary-hover hover:shadow-lg sm:w-auto">
            Get Started Free <ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
          <Link to="/login" className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-surface2 px-6 text-base font-medium text-ink transition-colors hover:bg-hover sm:w-auto">Sign In</Link>
        </div>
      </Reveal>
    </section>
  )
}
