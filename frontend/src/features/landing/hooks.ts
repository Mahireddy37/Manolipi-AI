import { useEffect, useRef, useState } from 'react'

/** True when the visitor (or the app's own setting) asks for less motion. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce'
}

/** Becomes true (once) when the element scrolls into view. */
export function useInView<T extends HTMLElement>(rootMargin = '0px 0px -10% 0px') {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false) // same on the server and the first client render (the page is prerendered)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin })
    io.observe(el)
    return () => io.disconnect()
  }, [seen, rootMargin])
  return [ref, seen] as const
}

/** True while the element is on screen (used to pause demo loops that nobody can see). */
export function useOnScreen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setOn(true); return }
    const io = new IntersectionObserver(([e]) => setOn(!!e?.isIntersecting), { threshold: 0.25 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, on] as const
}

/** Reveals `text` one character at a time while `run` is true. With reduced motion the full text shows at once. */
export function useTyped(text: string, run: boolean, speed = 18) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!run) { setN(0); return }
    if (prefersReducedMotion()) { setN(text.length); return }
    setN(0)
    const id = window.setInterval(() => setN((c) => { if (c >= text.length) { window.clearInterval(id); return c } return c + 1 }), speed)
    return () => window.clearInterval(id)
  }, [text, run, speed])
  return { shown: text.slice(0, n), done: n >= text.length }
}

/** Counts 0..steps-1 repeatedly while `run` is true. With reduced motion it rests on the last step. */
export function useStepper(steps: number, ms: number, run: boolean) {
  const [step, setStep] = useState(0)
  useEffect(() => {
    if (prefersReducedMotion()) { setStep(steps - 1); return }
    if (!run) return
    const id = window.setInterval(() => setStep((s) => (s + 1) % steps), ms)
    return () => window.clearInterval(id)
  }, [steps, ms, run])
  return [step, setStep] as const
}
