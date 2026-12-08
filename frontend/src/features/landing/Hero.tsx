import { Link } from 'react-router-dom'
import { ArrowRight, Bell, CalendarDays, Check, FileText, Sparkles } from 'lucide-react'

const chip = 'absolute hidden items-center gap-2 rounded-xl bg-surface px-3 py-2 text-xs text-ink shadow-[0_8px_30px_rgba(0,0,0,.08)] lg:flex'

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden px-4 pb-10 pt-32 sm:px-6 sm:pt-40">
      <div className="lp-glow pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="lp-grid-fade pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
      <div className="lp-drift pointer-events-none absolute -left-24 top-24 h-72 w-72 rounded-full bg-blush opacity-70 blur-3xl" aria-hidden="true" />
      <div className="lp-drift pointer-events-none absolute -right-20 top-40 h-72 w-72 rounded-full bg-primary-soft opacity-80 blur-3xl" style={{ animationDelay: '-6s' }} aria-hidden="true" />

      {/* Floating illustrative chips (decorative; sample text only) */}
      <div className="pointer-events-none absolute inset-0 mx-auto max-w-6xl" aria-hidden="true">
        <div className={`${chip} lp-float left-2 top-44`}><span className="flex h-5 w-5 items-center justify-center rounded-full bg-success-soft text-success"><Check size={12} /></span>Task completed</div>
        <div className={`${chip} lp-float-slow right-4 top-40`}><span className="flex h-5 w-5 items-center justify-center rounded-full bg-warning-soft text-warning"><Bell size={12} /></span>Reminder · 4:30 PM</div>
        <div className={`${chip} lp-float-slow left-10 top-80`}><span className="flex h-5 w-5 items-center justify-center rounded-full bg-blush text-blush-ink"><FileText size={12} /></span>New note saved</div>
        <div className={`${chip} lp-float right-12 top-[22rem]`}><span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-soft text-primary"><CalendarDays size={12} /></span>Team sync · Tomorrow</div>
      </div>

      <div className="relative mx-auto max-w-3xl text-center">
        <p className="mx-auto mb-5 inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-sm font-medium text-primary">
          <Sparkles size={14} aria-hidden="true" />Your AI-powered productivity workspace
        </p>
        <h1 className="text-5xl font-semibold leading-[1.05] tracking-tight text-ink sm:text-6xl md:text-7xl">
          Think clearly.<br />Stay organized.<br /><span className="text-primary">Achieve more.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-base text-muted sm:text-lg">
          Bring your notes, tasks, reminders, schedules, and AI assistant together in one intelligent workspace designed to simplify your everyday life.
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link to="/register" className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-6 text-base font-medium text-white transition-all hover:bg-primary-hover hover:shadow-lg sm:w-auto">
            Get Started Free <ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
          <a href="#preview" className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-surface2 px-6 text-base font-medium text-ink transition-colors hover:bg-hover sm:w-auto">Explore Manolipi</a>
        </div>
      </div>
    </section>
  )
}
