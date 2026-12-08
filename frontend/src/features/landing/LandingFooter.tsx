import { Link } from 'react-router-dom'
import { Logo } from '../../components/layout/Logo'

export function LandingFooter() {
  return (
    <footer className="bg-sidebar px-4 py-12 sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 md:flex-row md:justify-between">
        <div className="max-w-xs">
          <div className="flex items-center gap-2"><Logo size={26} /><span className="font-semibold">Manolipi</span></div>
          <p className="mt-3 text-sm text-muted">A personal workspace for your notes, tasks, reminders, calendar and an AI assistant that answers from your own data.</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-14 gap-y-3 text-sm sm:grid-cols-3">
          <a href="/#features" className="text-muted hover:text-ink">Features</a>
          <a href="/#about" className="text-muted hover:text-ink">About</a>
          <Link to="/privacy-policy" className="text-muted hover:text-ink">Privacy Policy</Link>
          <Link to="/terms-and-conditions" className="text-muted hover:text-ink">Terms and Conditions</Link>
        </nav>
      </div>
      <p suppressHydrationWarning className="mx-auto mt-10 max-w-6xl border-t border-line pt-6 text-xs text-muted">© {new Date().getFullYear()} Manolipi. All rights reserved.</p>
    </footer>
  )
}
