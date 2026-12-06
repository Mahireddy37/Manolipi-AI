import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  hidden?: boolean
}

/** Small accessible action menu (button + popup list). Esc closes, arrow keys move, focus returns to the trigger. */
export function Menu({ trigger, label, items, align = 'right', text }: { trigger: ReactNode; label: string; items: MenuItem[]; align?: 'left' | 'right'; text?: boolean }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const id = useId()
  const visible = items.filter((i) => !i.hidden)

  useEffect(() => {
    if (!open) return
    const first = wrap.current?.querySelector<HTMLElement>('[role=menuitem]')
    first?.focus()
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(wrap.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
      btn.current?.focus()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      els[(i + 1) % els.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      els[(i - 1 + els.length) % els.length]?.focus()
    } else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div ref={wrap} className="relative inline-block" onKeyDown={open ? onKey : undefined}>
      <button
        ref={btn}
        type="button"
        aria-label={text ? undefined : label} // text triggers are named by their visible text (WCAG 2.5.3 label in name)
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-8 cursor-pointer items-center justify-center rounded-md hover:bg-hover hover:text-ink ${text ? 'border border-line-strong px-1 text-ink' : 'w-8 text-muted'}`}
      >
        {trigger}
      </button>
      {open && (
        <div id={id} role="menu" aria-label={label} className={`absolute z-40 mt-1 min-w-48 rounded-lg border border-line bg-surface p-1 shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {visible.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              type="button"
              tabIndex={-1}
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
              className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-hover ${it.danger ? 'text-danger' : 'text-ink'}`}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
