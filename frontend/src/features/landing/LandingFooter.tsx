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
      <div className="mx-auto mt-10 flex max-w-6xl items-center justify-between gap-4 border-t border-line pt-6">
        <p suppressHydrationWarning className="text-xs text-muted">© {new Date().getFullYear()} Manolipi. All rights reserved.</p>
        <div className="flex items-center gap-4">
          <a href="https://github.com/Mahireddy37" target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub" className="text-ink transition-opacity hover:opacity-70">
            <GitHubMark />
          </a>
          <a href="https://x.com/Mahireddy_g" target="_blank" rel="noopener noreferrer" aria-label="X" title="X" className="text-ink transition-opacity hover:opacity-70">
            <XMark />
          </a>
        </div>
      </div>
    </footer>
  )
}

/** GitHub's mark (Octicons, MIT). */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

/** The X logo (Simple Icons, CC0). */
function XMark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
    </svg>
  )
}
