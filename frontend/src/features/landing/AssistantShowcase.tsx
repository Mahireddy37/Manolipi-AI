import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Reveal, SectionHead } from './Reveal'
import { useOnScreen, useTyped } from './hooks'

// Demonstration conversations with invented data. The real assistant only reads the signed-in user's own workspace.
const CONVOS = [
  { q: 'What are my pending tasks today?', a: 'You have 3 pending tasks today:\n• Send invoice (due 5:00 PM) [1]\n• Review pull requests (high priority) [2]\n• Prepare weekly report\nWant me to suggest a free slot for the report?', src: ['Task: Send invoice', 'Task: Review pull requests'] },
  { q: 'Summarize my recent notes.', a: 'Your three latest notes are about the launch plan, client feedback and roadmap ideas. The common thread is shortening onboarding, mentioned in two of them [1][2].', src: ['Note: Client feedback summary', 'Note: Roadmap ideas'] },
  { q: 'What is my schedule for tomorrow?', a: 'Tomorrow you have two events:\n• 10:00 AM  Design review\n• 2:30 PM  Team sync\nYou are free between 11:00 AM and 2:00 PM.', src: [] },
  { q: 'Do I have any overdue tasks?', a: 'Yes, one task is overdue: Renew software licence, due Monday. Everything else is on track.', src: ['Task: Renew software licence'] },
  { q: 'Show my upcoming reminders.', a: 'Your next reminders:\n• Today 4:30 PM  Submit expense report\n• Tomorrow 10:00 AM  Call the dentist\n• Friday 9:00 AM  Renew passport', src: [] },
]

export function AssistantShowcase() {
  const [i, setI] = useState(0)
  const [ref, onScreen] = useOnScreen<HTMLDivElement>()
  const c = CONVOS[i]!
  const { shown, done } = useTyped(c.a, onScreen, 12)

  return (
    <section id="assistant" aria-label="AI Assistant" className="px-4 py-20 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-5xl">
        <SectionHead eyebrow="AI Assistant" title="Your workspace. Now with intelligence.">
          Ask in plain language and get answers that point back to your own notes, tasks, events, and reminders.
        </SectionHead>
        <Reveal className="mt-12">
          <div ref={ref} className="grid gap-6 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <p className="mb-3 text-sm font-medium text-muted">Try a question</p>
              <ul className="space-y-2" aria-label="Example questions">
                {CONVOS.map((x, n) => (
                  <li key={x.q}>
                    <button type="button" aria-pressed={i === n} onClick={() => setI(n)} className={`w-full cursor-pointer rounded-xl px-4 py-3 text-left text-sm transition-all ${i === n ? 'bg-primary-soft font-medium text-primary' : 'bg-surface2 text-ink hover:bg-hover'}`}>{x.q}</button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl bg-sidebar p-4 shadow-[0_0_0_1px_var(--border)] sm:p-6 lg:col-span-3">
              <div className="mb-4 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium"><Sparkles size={16} className="text-primary" aria-hidden="true" />MindFlow Assistant</span>
                <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs text-ink">Demonstration</span>
              </div>
              <div className="min-h-64 space-y-4 text-sm" aria-live="polite">
                <p key={`q${i}`} className="lp-pop ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-white">{c.q}</p>
                <div key={`a${i}`} className="lp-pop flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blush text-blush-ink" aria-hidden="true"><Sparkles size={14} /></span>
                  <div className="min-w-0 max-w-[92%]">
                    <p className="whitespace-pre-line rounded-2xl rounded-tl-md bg-bg px-4 py-2.5 leading-relaxed">{shown}{!done && <span className="lp-caret" aria-hidden="true" />}</p>
                    {done && c.src.length > 0 && (
                      <p className="lp-pop mt-2 flex flex-wrap gap-1.5 text-xs text-muted">{c.src.map((s, n) => <span key={s} className="rounded-md bg-surface2 px-2 py-0.5">[{n + 1}] {s}</span>)}</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <p className="mt-6 text-center text-xs text-muted">These conversations are demonstrations written with made-up data. In the app, the assistant answers only from the notes, tasks, events and reminders of the account you are signed in to.</p>
        </Reveal>
      </div>
    </section>
  )
}
