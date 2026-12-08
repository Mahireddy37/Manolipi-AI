import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  hidden?: boolean
}

const GAP = 4
const EDGE = 8

interface Placed { left: number; top?: number; bottom?: number; maxHeight: number }

/**
 * Works out where the popup goes: below the trigger when it fits, otherwise above, whichever side has more room (the list then
 * scrolls inside its own max-height). Horizontally it lines up with the trigger's chosen edge but never leaves the viewport.
 */
export function placeMenu(trigger: DOMRect, menu: { width: number; height: number }, view: { width: number; height: number }, align: 'left' | 'right'): Placed {
  const below = view.height - trigger.bottom - GAP - EDGE
  const above = trigger.top - GAP - EDGE
  const up = menu.height > below && above > below
  const room = Math.max(80, up ? above : below)
  let left = align === 'right' ? trigger.right - menu.width : trigger.left
  left = Math.max(EDGE, Math.min(left, view.width - menu.width - EDGE))
  return { left, maxHeight: room, ...(up ? { bottom: view.height - trigger.top + GAP } : { top: trigger.bottom + GAP }) }
}

/**
 * Small accessible action menu (button + popup list). The popup is rendered in a portal on the page itself, so no parent with
 * `overflow: hidden/auto` can clip it, and it flips upwards near the bottom of the screen. It follows its trigger while the page
 * scrolls or resizes. Esc or a click outside closes it, arrow keys move, and focus returns to the trigger.
 */
export function Menu({ trigger, label, items, align = 'right', text }: { trigger: ReactNode; label: string; items: MenuItem[]; align?: 'left' | 'right'; text?: boolean }) {
  const [open, setOpen] = useState(false)
  const [placed, setPlaced] = useState<Placed | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const visible = items.filter((i) => !i.hidden)

  const place = () => {
    const t = btn.current?.getBoundingClientRect()
    const m = menu.current
    if (!t || !m) return
    // The trigger scrolled out of sight (e.g. its row left the visible part of a scrolling list): close instead of floating.
    if (t.bottom < 0 || t.top > window.innerHeight || t.right < 0 || t.left > window.innerWidth) return setOpen(false)
    const w = m.offsetWidth, h = m.scrollHeight
    setPlaced(placeMenu(t, { width: w, height: h }, { width: document.documentElement.clientWidth, height: window.innerHeight }, align))
  }

  // Measure before paint so the first frame is already in the right place (no jump).
  useLayoutEffect(() => {
    if (!open) { setPlaced(null); return }
    place()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, visible.length])

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true })
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node
      if (!btn.current?.contains(n) && !menu.current?.contains(n)) setOpen(false)
    }
    const onMove = () => place()
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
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
    <div className="relative inline-block" onKeyDown={open ? onKey : undefined}>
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
      {open && createPortal(
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKey}
          style={{ position: 'fixed', left: placed?.left ?? 0, top: placed?.top, bottom: placed?.bottom, maxHeight: placed?.maxHeight, visibility: placed ? 'visible' : 'hidden' }}
          className="z-[1000] min-w-48 overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-lg"
        >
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
        </div>,
        document.body,
      )}
    </div>
  )
}
