import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from '../../components/layout/Logo'
import { Button } from '../../components/ui/Button'
import { Field, Input, PasswordInput } from '../../components/ui/Form'
import { Banner } from '../../components/ui/Display'
import { useSession } from '../../data/hooks'
import { setSession } from '../../data/store'
import { updateProfile } from '../../data/repository'
import { supabase, authConfigured, initialLinkError, initialLinkHadToken, linkErrorMessage } from '../../lib/supabase'
import { resendConfirmation, signOut, isNotConfirmed, NOT_CONFIRMED_MSG } from '../../lib/authSync'

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-sidebar px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2"><Logo size={30} /><span className="text-lg font-semibold">MindFlow AI</span></div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="mb-4 mt-1 text-sm text-muted">{subtitle}</p>
          {!authConfigured && <div className="mb-4"><Banner>Demo mode: Supabase is not configured (set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in frontend/.env). No real account is created and passwords are never checked.</Banner></div>}
          {children}
        </div>
      </div>
    </div>
  )
}

function ResendButton({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [err, setErr] = useState('')
  const [wait, setWait] = useState(0)
  const go = async () => {
    setState('sending'); setErr('')
    const e = await resendConfirmation(email)
    if (e) { setErr(e); setState('idle'); return }
    setState('sent'); setWait(60)
    const id = window.setInterval(() => setWait((w) => { if (w <= 1) { window.clearInterval(id); setState('idle'); return 0 } return w - 1 }), 1000)
  }
  return (
    <div className="space-y-2">
      <Button className="w-full" onClick={go} disabled={state === 'sending' || wait > 0}>
        {state === 'sending' ? 'Sending…' : wait > 0 ? `Email sent — resend in ${wait}s` : 'Resend confirmation email'}
      </Button>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  )
}

function ResendPanel() {
  const [email, setEmail] = useState('')
  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      <Field label="Email to send the new link to">{(id) => <Input id={id} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      {emailOk(email) && <ResendButton email={email} />}
    </div>
  )
}

const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)

function useAuthRedirect() {
  const session = useSession()
  const loc = useLocation()
  void loc
  const from = '/' // after signing in the user always lands on the Dashboard, never on a previously visited page
  return { session, from }
}

export function LoginPage() {
  const { session, from } = useAuthRedirect()
  const loc = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [authError, setAuthError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const nav = loc.state as { verified?: boolean; linkError?: string | null } | null
  const verified = !!nav?.verified
  const linkMsg = linkErrorMessage(nav?.linkError ?? initialLinkError)
  if (session) return <Navigate to={from} replace />

  const start = (e: string, name: string) => {
    setSession({ email: e, name, demo: true, startedAt: new Date().toISOString() })
    updateProfile({ email: e, name })
    navigate(from, { replace: true })
  }
  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    const next: typeof errors = {}
    if (!emailOk(email)) next.email = 'Enter a valid email address.'
    if (!password) next.password = authConfigured ? 'Enter your password.' : 'Enter any password (demo mode does not check it).'
    setErrors(next)
    setAuthError('')
    setUnconfirmed(false)
    if (Object.keys(next).length) return
    if (!supabase) {
      start(email, email.split('@')[0])
      setPassword('')
      return
    }
    setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    setPassword('') // never retained
    if (error) {
      if (isNotConfirmed(error)) { setUnconfirmed(true); return setAuthError(NOT_CONFIRMED_MSG) }
      return setAuthError(error.code === 'invalid_credentials' ? 'Incorrect email or password.' : error.message)
    }
    navigate(from, { replace: true }) // session store is updated by the auth listener
  }

  return (
    <AuthFrame title="Sign in" subtitle="Welcome back to your workspace.">
      {verified && <p role="status" className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">Email verified successfully. Please sign in to continue.</p>}
      {linkMsg && !verified && <div className="mb-3 space-y-2"><p role="alert" className="text-sm text-danger">{linkMsg}</p><ResendPanel /></div>}
      <form onSubmit={submit} className="space-y-3" noValidate autoComplete="off">
        <Field label="Email" error={errors.email}>{(id) => <Input id={id} type="email" autoComplete={verified ? 'off' : 'email'} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />}</Field>
        <Field label="Password" error={errors.password}>{(id) => <PasswordInput id={id} autoComplete={verified ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} />}</Field>
        {authError && <p role="alert" className="text-sm text-danger">{authError}</p>}
        {unconfirmed && <ResendButton email={email} />}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>{authConfigured ? (busy ? 'Signing in…' : 'Sign in') : 'Sign in (demo)'}</Button>
        {!authConfigured && <Button className="w-full" onClick={() => start('demo@mindflow.local', 'Demo User')}>Continue with demo account</Button>}
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link to="/reset-password" className="text-primary hover:underline">Forgot password?</Link>
        <Link to="/register" className="text-primary hover:underline">Create account</Link>
      </div>
    </AuthFrame>
  )
}

export function RegisterPage() {
  const { session, from } = useAuthRedirect()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [authError, setAuthError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  if (session) return <Navigate to={from} replace />

  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    setAuthError('')
    const next: Record<string, string> = {}
    if (!name.trim()) next.name = 'Enter your name.'
    if (!emailOk(email)) next.email = 'Enter a valid email address.'
    if (password.length < 8) next.password = 'Use at least 8 characters.'
    setErrors(next)
    if (Object.keys(next).length) return
    if (!supabase) {
      setSession({ email, name: name.trim(), demo: true, startedAt: new Date().toISOString() })
      updateProfile({ email, name: name.trim() })
      setPassword('')
      navigate('/', { replace: true })
      return
    }
    setBusy(true)
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: window.location.origin + '/auth/confirm' } })
    setBusy(false)
    setPassword('')
    if (error) return setAuthError(error.message) // e.g. email delivery failure: the Resend button below stays available
    // Never enter the app straight after signup: a session only counts once Supabase reports the email as confirmed.
    if (data.session && data.user?.email_confirmed_at) navigate('/', { replace: true })
    else setNotice('Check your inbox to confirm your account.')
  }

  return (
    <AuthFrame title="Create your account" subtitle={authConfigured ? 'Create your MindFlow AI account.' : 'Set up a demo workspace in this browser.'}>
      {notice ? (
        <div role="status" className="space-y-3 text-sm">
          <p className="font-medium">{notice}</p>
          <p className="text-muted">We sent a link to <strong>{email}</strong>. Open it on this device to finish signing up. Check your spam folder too.</p>
          <ResendButton email={email} />
          <Link to="/login" className="block text-center text-primary hover:underline">Back to sign in</Link>
        </div>
      ) : (
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Name" error={errors.name}>{(id) => <Input id={id} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Email" error={errors.email}>{(id) => <Input id={id} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password" error={errors.password} hint={authConfigured ? 'At least 8 characters.' : 'Demo only — validated for length, then discarded.'}>{(id) => <PasswordInput id={id} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        {authError && <p role="alert" className="text-sm text-danger">{authError}</p>}
        {authError && authConfigured && emailOk(email) && <ResendButton email={email} />}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>{authConfigured ? (busy ? 'Creating…' : 'Create account') : 'Register (demo)'}</Button>
      </form>
      )}
      <p className="mt-4 text-sm">Already registered? <Link to="/login" className="text-primary hover:underline">Sign in</Link></p>
    </AuthFrame>
  )
}

let confirmCheck: Promise<{ ok: boolean; code: string | null }> | null = null
/** Verifies a signup link once per page load, then signs out so the user must log in manually. */
function verifySignupOnce() {
  if (confirmCheck) return confirmCheck
  confirmCheck = (async () => {
    if (!supabase) return { ok: false, code: 'not_configured' }
    if (initialLinkError) return { ok: false, code: initialLinkError }
    const params = new URLSearchParams(window.location.search)
    const tokenHash = params.get('token_hash')
    let ok = false
    if (tokenHash) {
      window.history.replaceState(null, '', window.location.pathname)
      const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: (params.get('type') as 'signup' | 'email') || 'email' })
      ok = !error
      if (error) return { ok: false, code: error.code ?? 'otp_expired' }
    } else if (initialLinkHadToken) {
      const { data } = await supabase.auth.getSession()
      ok = !!data.session?.user?.email_confirmed_at
    }
    if (ok) await signOut() // verification must not log the user in
    return { ok, code: ok ? null : 'otp_expired' }
  })()
  return confirmCheck
}

export function ConfirmEmailPage() {
  const navigate = useNavigate()
  useEffect(() => {
    let alive = true
    verifySignupOnce().then((r) => {
      if (alive) navigate('/login', { replace: true, state: r.ok ? { verified: true } : { linkError: r.code } })
    })
    return () => { alive = false }
  }, [navigate])
  return <AuthFrame title="Verifying your email" subtitle="One moment..."><p role="status" className="text-sm text-muted">Checking your confirmation link...</p></AuthFrame>
}

export function ResetPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    if (!emailOk(email)) return setError('Enter a valid email address.')
    setError('')
    if (supabase) {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/update-password` })
      if (err) return setError(err.message)
    }
    setSent(true)
  }
  return (
    <AuthFrame title="Reset password" subtitle="We'll show you what would happen in the real product.">
      {sent ? (
        <div role="status" className="space-y-3 text-sm">
          <p>{authConfigured ? <>If an account exists for <strong>{email}</strong>, a reset link has been sent.</> : <>Demo mode: no email was sent. In production, a reset link would be sent to <strong>{email}</strong>.</>}</p>
          <Link to="/login" className="text-primary hover:underline">Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label="Email" error={error}>{(id) => <Input id={id} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Button type="submit" variant="primary" className="w-full">{authConfigured ? 'Send reset link' : 'Send reset link (demo)'}</Button>
          <Link to="/login" className="block text-center text-sm text-primary hover:underline">Back to sign in</Link>
        </form>
      )}
    </AuthFrame>
  )
}

let recoveryCheck: Promise<boolean> | null = null
/**
 * Resolves true once a recovery session exists. Handles both link styles:
 *  - implicit: supabase-js already turned #access_token=… into a session during client start-up;
 *  - token_hash: ?token_hash=…&type=recovery is exchanged here with verifyOtp (one-time, runs in JS only,
 *    so mail scanners that merely fetch the URL cannot use it up).
 * The promise is cached so a double render never consumes a one-time token twice.
 */
function validateRecoveryOnce(): Promise<boolean> {
  if (recoveryCheck) return recoveryCheck
  recoveryCheck = (async () => {
    if (!supabase || initialLinkError) return false
    const params = new URLSearchParams(window.location.search)
    const tokenHash = params.get('token_hash')
    if (tokenHash) {
      window.history.replaceState(null, '', window.location.pathname) // drop the token from the address bar
      const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
      return !error
    }
    // supabase-js finishes reading the URL before getSession() resolves
    const { data } = await supabase.auth.getSession()
    return !!data.session
  })()
  return recoveryCheck
}

export function UpdatePasswordPage() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<'checking' | 'ready' | 'invalid'>(supabase ? 'checking' : 'invalid')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({})
  const [authError, setAuthError] = useState('')
  const [busy, setBusy] = useState(false)

  // Validate the reset link exactly once per page load (React StrictMode runs effects twice in dev).
  useEffect(() => {
    if (!supabase) return
    let alive = true
    validateRecoveryOnce().then((ok) => { if (alive) setPhase(ok ? 'ready' : 'invalid') })
    return () => { alive = false }
  }, [])

  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    setAuthError('')
    const next: typeof errors = {}
    if (password.length < 8) next.password = 'Use at least 8 characters.'
    if (confirm !== password) next.confirm = 'Passwords do not match.'
    setErrors(next)
    if (Object.keys(next).length || !supabase) return
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) return setAuthError(error.message)
    setPassword(''); setConfirm('')
    navigate('/', { replace: true })
  }

  return (
    <AuthFrame title="Set a new password" subtitle="Choose a new password for your account.">
      {phase === 'checking' && <p role="status" className="text-sm text-muted">Checking your reset link…</p>}
      {phase === 'invalid' && (
        <div role="alert" className="space-y-3 text-sm">
          <p className="text-danger">{authConfigured ? 'This reset link is invalid or has expired.' : 'Password reset needs Supabase to be configured.'}</p>
          <Link to="/reset-password" className="text-primary hover:underline">Request a new reset link</Link>
        </div>
      )}
      {phase === 'ready' && (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label="New password" error={errors.password} hint="At least 8 characters.">{(id) => <PasswordInput id={id} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} />}</Field>
          <Field label="Confirm new password" error={errors.confirm}>{(id) => <PasswordInput id={id} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={!!errors.confirm} />}</Field>
          {authError && <p role="alert" className="text-sm text-danger">{authError}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</Button>
        </form>
      )}
    </AuthFrame>
  )
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const session = useSession()
  const loc = useLocation()
  if (!session || (authConfigured && session.demo)) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  return <>{children}</>
}
