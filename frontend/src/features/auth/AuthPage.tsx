import { Activity, ArrowLeft, LockKeyhole } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, type Location } from 'react-router'
import { useAuth } from '@/app/auth-context'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api-client'
import { authApi } from './auth-api'
import { validateLogin, validateSignup, type AuthFormErrors } from './validation'

interface AuthRouteState {
  from?: Pick<Location, 'pathname' | 'search' | 'hash'>
  registered?: boolean
  email?: string
}

function backendErrorMessage(error: unknown, mode: 'login' | 'signup') {
  if (!(error instanceof ApiError)) return 'Unable to complete the request. Please try again.'
  if (error.code === 'network_error') return 'Could not reach the authentication service. Check your connection and try again.'
  if (error.code === 'invalid_credentials') return 'Email or password is incorrect.'
  if (error.code === 'rate_limited') return `Too many sign-in attempts. Try again${error.retryAfterSeconds ? ` in ${error.retryAfterSeconds} seconds` : ' later'}.`
  if (error.code === 'email_already_registered') return 'An account with this email already exists. Sign in instead.'
  if (error.code === 'invalid_input') return 'Check the name, email, and password requirements and try again.'
  if (mode === 'signup' && error.status === 409) return 'An account with this email already exists. Sign in instead.'
  return 'The authentication service could not complete this request. Please try again.'
}

function safeReturnPath(state: AuthRouteState | null) {
  const from = state?.from
  if (!from?.pathname || !from.pathname.startsWith('/') || from.pathname.startsWith('//')) return '/overview'
  return `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`
}

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const isSignup = mode === 'signup'
  const navigate = useNavigate()
  const location = useLocation()
  const routeState = location.state as AuthRouteState | null
  const { login } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState(routeState?.email ?? '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errors, setErrors] = useState<AuthFormErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitError(null)
    const nextErrors = isSignup
      ? validateSignup(name, email, password, confirmPassword)
      : validateLogin(email, password)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setIsSubmitting(true)
    try {
      const cleanEmail = email.trim()
      if (isSignup) {
        await authApi.signup({ name: name.trim(), email: cleanEmail, password })
        navigate('/login', { replace: true, state: { registered: true, email: cleanEmail } })
        return
      }
      await login({ email: cleanEmail, password })
      navigate(safeReturnPath(routeState), { replace: true })
    } catch (error) {
      setSubmitError(backendErrorMessage(error, mode))
      if (error instanceof ApiError && error.code === 'email_already_registered') {
        setErrors((previous) => ({ ...previous, email: 'This email already has an account.' }))
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const fieldError = (field: keyof AuthFormErrors) => errors[field]

  return <div className="min-h-screen bg-[#f5f7fa] px-4 py-8">
    <div className="mx-auto flex max-w-[980px] items-center justify-between">
      <Link to="/login" className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-slate-900"><span className="grid size-7 place-items-center rounded-md bg-blue-600 text-white"><Activity className="size-4" /></span>ApiDeck</Link>
      <Link to="/overview" className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-900"><ArrowLeft className="size-3" /> Back to dashboard</Link>
    </div>
    <div className="mx-auto mt-14 grid max-w-[820px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:grid-cols-[0.9fr_1.1fr]">
      <div className="hidden bg-[#101a2b] p-8 text-white md:block">
        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[9px] text-blue-200"><Activity className="size-3" /> API observability workspace</span>
        <h1 className="mt-8 text-2xl font-semibold leading-tight tracking-tight">Understand every request.<br />Keep your APIs healthy.</h1>
        <p className="mt-3 max-w-xs text-[11px] leading-5 text-slate-400">Sign in to your ApiDeck workspace to continue.</p>
        <div className="mt-12 rounded-lg border border-white/10 bg-white/[0.04] p-4"><div className="flex items-center gap-2 text-[10px] font-medium"><span className="size-2 rounded-full bg-emerald-400" /> Secure account access</div><div className="mt-3 h-14 rounded bg-gradient-to-r from-blue-500/15 via-indigo-400/20 to-emerald-400/10" /></div>
      </div>
      <div className="p-6 sm:p-9">
        <div className="mb-6">
          <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-blue-600">ApiDeck account</div>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">{isSignup ? 'Create your account' : 'Welcome back'}</h2>
          <p className="mt-1 text-[10px] text-slate-500">{isSignup ? 'Create an account to access the dashboard.' : 'Sign in to access your dashboard.'}</p>
        </div>
        {!isSignup && routeState?.registered && <div role="status" className="mb-4 rounded-md border border-emerald-100 bg-emerald-50 px-3 py-2 text-[10px] text-emerald-800">Account created. Sign in with your email and password.</div>}
        {submitError && <div role="alert" className="mb-4 rounded-md border border-rose-100 bg-rose-50 px-3 py-2 text-[10px] text-rose-800">{submitError}</div>}
        <form className="space-y-3" onSubmit={onSubmit} noValidate>
          {isSignup && <label className="block text-[10px] font-medium text-slate-700">Full name<Input className="mt-1" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required maxLength={100} aria-invalid={Boolean(fieldError('name'))} aria-describedby={fieldError('name') ? 'name-error' : undefined} />{fieldError('name') && <span id="name-error" className="mt-1 block text-rose-700">{fieldError('name')}</span>}</label>}
          <label className="block text-[10px] font-medium text-slate-700">Email<Input className="mt-1" value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" required maxLength={254} aria-invalid={Boolean(fieldError('email'))} aria-describedby={fieldError('email') ? 'email-error' : undefined} />{fieldError('email') && <span id="email-error" className="mt-1 block text-rose-700">{fieldError('email')}</span>}</label>
          <label className="block text-[10px] font-medium text-slate-700">Password<Input className="mt-1" value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} required minLength={isSignup ? 12 : 1} aria-invalid={Boolean(fieldError('password'))} aria-describedby={fieldError('password') ? 'password-error' : undefined} />{fieldError('password') && <span id="password-error" className="mt-1 block text-rose-700">{fieldError('password')}</span>}</label>
          {isSignup && <label className="block text-[10px] font-medium text-slate-700">Confirm password<Input className="mt-1" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} type="password" autoComplete="new-password" required aria-invalid={Boolean(fieldError('confirmPassword'))} aria-describedby={fieldError('confirmPassword') ? 'confirm-password-error' : undefined} />{fieldError('confirmPassword') && <span id="confirm-password-error" className="mt-1 block text-rose-700">{fieldError('confirmPassword')}</span>}</label>}
          <Button className="mt-2 w-full" type="submit" disabled={isSubmitting}>{isSubmitting ? (isSignup ? 'Creating account…' : 'Signing in…') : (isSignup ? 'Create account' : 'Sign in')} <LockKeyhole className="size-3.5" /></Button>
        </form>
        <p className="mt-5 text-center text-[10px] text-slate-500">{isSignup ? 'Already have an account?' : 'New to ApiDeck?'} <Link className="font-semibold text-blue-700 hover:underline" to={isSignup ? '/login' : '/signup'}>{isSignup ? 'Sign in' : 'Create an account'}</Link></p>
        <Card className="mt-5 border-slate-100 bg-slate-50 p-3 text-center text-[9px] text-slate-500">Authentication is managed by the ApiDeck API.</Card>
      </div>
    </div>
  </div>
}
