import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Menu, Moon, Sun, X } from 'lucide-react'
import { Logo } from '../../components/layout/Logo'
import { IconButton } from '../../components/ui/Button'

const links = [
  { href: '#top', label: 'Home' },
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#about', label: 'About' },
]

export function LandingNav({ mode, onToggleTheme }: { mode: 'light' | 'dark'; onToggleTheme: () => void }) {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); toggleRef.current?.focus() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const dark = mode === 'dark'
  return (
    <header className={`fixed inset-x-0 top-0 z-40 transition-[background-color,backdrop-filter,box-shadow] duration-300 ${scrolled || open ? 'bg-bg/80 shadow-[0_1px_0_var(--border)] backdrop-blur-md' : 'bg-transparent'}`}>
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <a href="#top" className="flex items-center gap-2 rounded-md" aria-label="MindFlow AI, back to top">
          <Logo size={28} /><span className="text-base font-semibold tracking-tight">MindFlow AI</span>
        </a>
        <ul className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <li key={l.href}><a href={l.href} className="rounded-md px-3 py-1.5 text-sm text-muted transition-colors hover:bg-hover hover:text-ink">{l.label}</a></li>
          ))}
        </ul>
        <div className="flex items-center gap-1.5">
          <IconButton label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={onToggleTheme}>{/* Both icons ship in the prerendered markup; CSS shows the one for the current theme from the first frame. */}<Sun size={18} className="lp-icon-sun" /><Moon size={18} className="lp-icon-moon" /></IconButton>
          <Link to="/login" className="hidden h-9 items-center rounded-md px-3 text-sm font-medium text-ink transition-colors hover:bg-hover sm:inline-flex">Sign In</Link>
          <Link to="/register" className="hidden h-9 items-center rounded-md bg-primary px-3.5 text-sm font-medium text-white transition-colors hover:bg-primary-hover sm:inline-flex">Get Started</Link>
          <IconButton ref={toggleRef} label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="lp-mobile-menu" className="md:hidden" onClick={() => setOpen((o) => !o)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </IconButton>
        </div>
      </nav>
      <div id="lp-mobile-menu" hidden={!open} className="border-t border-line bg-bg/95 px-4 pb-4 pt-2 backdrop-blur-md md:hidden">
        <ul className="space-y-1">
          {links.map((l) => (
            <li key={l.href}><a href={l.href} onClick={() => setOpen(false)} className="block rounded-md px-3 py-2.5 text-base text-ink hover:bg-hover">{l.label}</a></li>
          ))}
        </ul>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link to="/login" className="inline-flex h-10 items-center justify-center rounded-md border border-line-strong text-sm font-medium hover:bg-hover">Sign In</Link>
          <Link to="/register" className="inline-flex h-10 items-center justify-center rounded-md bg-primary text-sm font-medium text-white hover:bg-primary-hover">Get Started</Link>
        </div>
      </div>
    </header>
  )
}
