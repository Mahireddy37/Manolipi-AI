import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md'

const base =
  'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer'
const variants: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-hover border border-transparent',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-hover',
  ghost: 'bg-transparent text-ink border border-transparent hover:bg-hover',
  danger: 'bg-danger text-white hover:opacity-90 border border-transparent',
}
const sizes: Record<Size, string> = { sm: 'h-8 px-2.5 text-sm', md: 'h-9 px-3.5 text-sm' }

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  { variant = 'secondary', size = 'md', icon, className = '', children, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...rest}>
      {icon}
      {children}
    </button>
  )
})

interface IconProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string // required: icon-only buttons must have an accessible name
  active?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconProps>(function IconButton(
  { label, active, className = '', children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink disabled:opacity-40 cursor-pointer ${active ? 'bg-selected text-ink' : ''} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
})
