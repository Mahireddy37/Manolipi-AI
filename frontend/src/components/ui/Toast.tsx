import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

interface ToastItem {
  id: number
  text: string
  tone: 'info' | 'error'
}
const Ctx = createContext<(text: string, tone?: 'info' | 'error') => void>(() => {})

export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const push = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x, { id, text, tone }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500)
  }, [])
  const value = useMemo(() => push, [push])
  return (
    <Ctx.Provider value={value}>
      {children}
      <div aria-live="polite" role="status" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
        {items.map((i) => (
          <div key={i.id} className={`pointer-events-auto rounded-lg border px-3.5 py-2 text-sm shadow-lg ${i.tone === 'error' ? 'border-danger bg-danger-soft text-ink' : 'border-line bg-surface text-ink'}`}>
            {i.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}
