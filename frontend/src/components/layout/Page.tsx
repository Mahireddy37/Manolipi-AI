import type { ReactNode } from 'react'

/** Generous workspace margins, as in the reference. `wide` is for editors and grids. */
export function Page({ children, wide, className = '' }: { children: ReactNode; wide?: boolean; className?: string }) {
  return <div className={`mx-auto w-full ${wide ? 'max-w-6xl' : 'max-w-5xl'} px-5 py-8 md:px-12 md:py-10 ${className}`}>{children}</div>
}
