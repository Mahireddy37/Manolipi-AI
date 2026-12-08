import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Reveal, SectionHead } from './Reveal'

// Answers describe what the app does today (see the README's "Implemented" list). No pricing, security or roadmap promises beyond that.
const FAQS = [
  { q: 'What is Manolipi?', a: 'Manolipi is a personal productivity workspace that brings notes, tasks, reminders, a calendar and an AI assistant into one app, with a dashboard that shows what matters today.' },
  { q: 'How does the AI assistant work?', a: 'You ask questions in plain language and it answers from your own notes, tasks, events, reminders and earlier conversations, with source references. It can suggest new tasks and reminders, but nothing is created until you confirm. Settings let you control what the assistant is allowed to use, including excluding individual notes.' },
  { q: 'Can I manage notes, tasks, and reminders together?', a: 'Yes. Tasks can have linked reminders, checklist items in a note can be turned into tasks, and everything shows up on your calendar, dashboard and search.' },
  { q: 'Is my personal information secure?', a: 'You sign in with an email and password, and new accounts confirm their email address. Each account has its own workspace, kept separate in the browser and in the database through row-level security, and the assistant only reads the account you are signed in to.' },
  { q: 'Can I use Manolipi on mobile devices?', a: 'Yes. Manolipi is a web app with a layout that adapts to phones, tablets and desktops, so you can open it in your mobile browser. There is no separate native app.' },
  { q: 'How do I get started?', a: 'Choose Get Started, create an account and confirm your email address. After you sign in you land on your dashboard, where you can capture a first note or task.' },
  { q: 'Is Manolipi free to use?', a: 'This page does not list any pricing, and creating an account does not ask for payment details.' },
]

export function Faq() {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <section id="faq" aria-label="Frequently asked questions" className="bg-sidebar px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-3xl">
        <SectionHead eyebrow="FAQ" title="Frequently asked questions" />
        <Reveal className="mt-12">
          <ul className="divide-y divide-line">
            {FAQS.map((f, i) => {
              const isOpen = open === i
              return (
                <li key={f.q}>
                  <h3>
                    <button type="button" id={`faq-q-${i}`} aria-expanded={isOpen} aria-controls={`faq-a-${i}`} onClick={() => setOpen(isOpen ? null : i)}
                      className="flex w-full cursor-pointer items-center justify-between gap-4 py-5 text-left text-base font-medium transition-colors hover:text-primary">
                      {f.q}
                      <ChevronDown size={18} className={`shrink-0 text-muted transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                  </h3>
                  <div id={`faq-a-${i}`} role="region" aria-labelledby={`faq-q-${i}`} className="lp-faq-body" data-open={isOpen}>
                    <div><p className="pb-5 pr-8 text-sm leading-relaxed text-muted">{f.a}</p></div>
                  </div>
                </li>
              )
            })}
          </ul>
        </Reveal>
      </div>
    </section>
  )
}
