// An optional short chime for new in-app notifications. Off by default; the choice is kept on this device only.
// Browsers may refuse audio until the user has interacted with the page; then it is silently skipped.
const KEY = 'manolipi.notificationSound'

export const soundEnabled = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const setSoundEnabled = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* storage unavailable */ } }

export function playChime(): void {
  if (!soundEnabled()) return
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    const t = ctx.currentTime
    for (const [i, f] of [880, 1175].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t + i * 0.16); g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.16 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.22)
      o.connect(g).connect(ctx.destination); o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.25)
    }
    window.setTimeout(() => void ctx.close().catch(() => {}), 900)
  } catch { /* audio not permitted */ }
}
