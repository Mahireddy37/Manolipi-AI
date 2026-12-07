import { FolderTree, Inbox, Rocket } from 'lucide-react'
import { Reveal, SectionHead } from './Reveal'
import { useOnScreen, useStepper } from './hooks'

const STEPS = [
  { n: 1, title: 'Capture', text: 'Save your ideas, notes, tasks, and important information.', icon: Inbox },
  { n: 2, title: 'Organize', text: 'Manage your information through folders, categories, schedules, and reminders.', icon: FolderTree },
  { n: 3, title: 'Achieve', text: 'Use the AI assistant and intelligent workspace tools to stay focused and productive.', icon: Rocket },
]

export function HowItWorks() {
  const [ref, onScreen] = useOnScreen<HTMLOListElement>()
  const [active] = useStepper(STEPS.length, 2200, onScreen)
  return (
    <section id="how-it-works" aria-label="How MindFlow works" className="bg-sidebar px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-5xl">
        <SectionHead eyebrow="How It Works" title="From scattered thoughts to a clear day" />
        <ol ref={ref} className="relative mt-14 grid gap-10 md:grid-cols-3 md:gap-6">
          <span className="absolute left-[16.6%] right-[16.6%] top-7 hidden h-px bg-line md:block" aria-hidden="true" />
          {STEPS.map((s, i) => {
            const on = active === i
            return (
              <li key={s.n}>
                <Reveal delay={i * 120} className="relative flex flex-col items-center text-center">
                  <span className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-2xl transition-all duration-500 ${on ? 'scale-110 bg-primary text-white shadow-lg' : 'bg-surface text-primary shadow-[0_0_0_1px_var(--border)]'}`} aria-hidden="true"><s.icon size={22} /></span>
                  <p className="mt-5 text-xs font-medium text-muted">Step {s.n}</p>
                  <h3 className="mt-1 text-xl font-semibold">{s.title}</h3>
                  <p className="mt-2 max-w-xs text-sm text-muted">{s.text}</p>
                </Reveal>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
