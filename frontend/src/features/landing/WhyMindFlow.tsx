import { CalendarCheck, Layers, Lock, MousePointerClick, SearchCheck, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Reveal, SectionHead } from './Reveal'

const BENEFITS = [
  { icon: Layers, title: 'All-in-one workspace', text: 'Notes, tasks, reminders and a calendar together.' },
  { icon: SearchCheck, title: 'AI-powered retrieval', text: 'Ask a question and get answers from your own content.' },
  { icon: MousePointerClick, title: 'Less app switching', text: 'One place instead of five tabs.' },
  { icon: SlidersHorizontal, title: 'Personalized', text: 'Theme, text size, contrast and motion are yours to set.' },
  { icon: Sparkles, title: 'Simple and distraction-free', text: 'A calm interface that stays out of your way.' },
  { icon: Lock, title: 'User-specific data access', text: 'Each account sees only its own workspace.' },
  { icon: CalendarCheck, title: 'Better daily organization', text: 'Know what is due, what is next and what can wait.' },
]

export function WhyMindFlow() {
  return (
    <section id="about" aria-label="Why Manolipi" className="px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHead eyebrow="About" title="Why Manolipi?">
          Manolipi is a personal productivity workspace that keeps everything you need to plan your day in one place.
        </SectionHead>
        <ul className="mt-14 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {BENEFITS.map((b, i) => (
            <li key={b.title}>
              <Reveal delay={(i % 4) * 70} className="group">
                <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-blush text-blush-ink transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110" aria-hidden="true"><b.icon size={19} /></span>
                <h3 className="text-base font-semibold">{b.title}</h3>
                <p className="mt-1 text-sm text-muted">{b.text}</p>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
