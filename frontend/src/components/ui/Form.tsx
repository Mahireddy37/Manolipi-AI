import { createPortal } from 'react-dom'
import { Children, forwardRef, isValidElement, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

import { ChevronDown, Eye, EyeOff } from 'lucide-react'

const control =
  'w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm text-ink placeholder:text-faint disabled:opacity-60'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...p }, ref) {
  return <input ref={ref} className={`${control} h-9 ${className}`} {...p} />
})

/** Password field with a show/hide eye toggle. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(function PasswordInput({ className = '', ...p }, ref) {
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <Input ref={ref} type={shown ? 'text' : 'password'} className={`pr-10 ${className}`} {...p} />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        title={shown ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 inline-flex w-10 cursor-pointer items-center justify-center rounded-r-md text-muted hover:text-ink"
      >
        {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      </button>
    </div>
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className = '', ...p }, ref) {
  return <textarea ref={ref} className={`${control} min-h-20 py-2 ${className}`} {...p} />
})

type Opt = { value: string; label: ReactNode; disabled: boolean }

function readOptions(children: ReactNode): Opt[] {
  const out: Opt[] = []
  const walk = (nodes: ReactNode) => {
    Children.forEach(nodes, (c) => {
      if (!isValidElement(c)) return
      const props = c.props as { value?: string | number; children?: ReactNode; disabled?: boolean }
      if (c.type === 'option') {
        const label = props.children
        out.push({ value: String(props.value ?? (typeof label === 'string' ? label : '')), label, disabled: !!props.disabled })
      } else if (props.children) walk(props.children)
    })
  }
  walk(children)
  return out
}

/** Dropdown with a smooth custom menu. Same API as a native <select> with <option> children. */
export function Select({ className = '', children, value, onChange, disabled, id, 'aria-label': ariaLabel, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const opts = readOptions(children)
  const current = String(value ?? '')
  const selected = opts.find((o) => o.value === current)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: '', t: 0 })
  const listId = useId()

  const openMenu = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < 180 && above > below
    const w = Math.min(r.width, 224)
    setPos({ left: r.right - w, width: w, maxH: Math.min(260, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    setActive(Math.max(0, opts.findIndex((o) => o.value === current)))
    setOpen(true)
  }
  const close = () => setOpen(false)
  const choose = (o: Opt) => {
    if (o.disabled) return
    onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as React.ChangeEvent<HTMLSelectElement>)
    close()
    btn.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!btn.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) close() }
    const onScroll = (e: Event) => { if (!list.current?.contains(e.target as Node)) close() }
    document.addEventListener('mousedown', away)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', close) }
  }, [open])

  useEffect(() => {
    if (open) (list.current?.children[active] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') { close(); return }
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openMenu() }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(opts.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(opts.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (opts[active]) choose(opts[active]) }
    else if (e.key.length === 1) {
      const now = Date.now()
      typed.current.text = now - typed.current.t > 700 ? e.key.toLowerCase() : typed.current.text + e.key.toLowerCase()
      typed.current.t = now
      const i = opts.findIndex((o) => typeof o.label === 'string' && o.label.toLowerCase().startsWith(typed.current.text))
      if (i >= 0) setActive(i)
    }
  }

  return (
    <>
      <button
        ref={btn}
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        data-autofocus={(rest as Record<string, unknown>)['data-autofocus']}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKey}
        className={`${control} flex h-9 cursor-pointer items-center justify-between gap-2 text-left transition-colors hover:border-muted ${className}`}
      >
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? ''}</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && pos && createPortal(
        <ul
          ref={list}
          id={listId}
          role="listbox"
          style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
          className="select-menu z-[1000] overflow-auto rounded-lg border border-line bg-surface p-1 shadow-xl"
        >
          {opts.map((o, i) => (
            <li
              key={o.value + i}
              role="option"
              aria-selected={o.value === current}
              aria-disabled={o.disabled || undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
              className={`relative flex min-h-9 cursor-pointer items-center rounded-md py-1.5 pl-3.5 pr-2.5 text-sm text-ink transition-colors ${i === active ? 'bg-hover' : ''} ${o.disabled ? 'cursor-not-allowed opacity-50' : ''}`}
            >
              {o.value === current && <span aria-hidden="true" className="absolute left-0.5 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary" />}
              <span className="min-w-0 truncate">{o.label}</span>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </>
  )
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-muted">{label}</label>
      {children(id)}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  )
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-10 shrink-0 cursor-pointer rounded-full border transition-colors ${checked ? 'border-primary bg-primary' : 'border-line-strong bg-selected'}`}
      >
        <span className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white shadow transition-all ${checked ? 'left-[1.15rem]' : 'left-0.5'}`} />
      </button>
    </div>
  )
}
