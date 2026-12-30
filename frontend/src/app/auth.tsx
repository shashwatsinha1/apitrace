import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { LoadingState } from '@/components/data/States'
import { ApiError, setCsrfToken, setUnauthorizedHandler } from '@/lib/api-client'
import { authApi, type AuthUser, type LoginRequest } from '@/features/auth/auth-api'
import { AuthContext, type AuthContextValue, type AuthStatus, useAuth } from './auth-context'
import { getRouteAccess } from './route-access'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('checking')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [checkAttempt, setCheckAttempt] = useState(0)

  const clearSession = useCallback(() => {
    setCsrfToken(null)
    setUser(null)
    setSessionError(null)
    setStatus('unauthenticated')
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(clearSession)
    return () => setUnauthorizedHandler(null)
  }, [clearSession])

  useEffect(() => {
    let active = true
    void authApi.currentUser().then(({ user: currentUser, csrf_token: csrfToken }) => {
      if (!active) return
      setCsrfToken(csrfToken)
      setUser(currentUser)
      setStatus('authenticated')
    }).catch((error: unknown) => {
      if (!active) return
      if (error instanceof ApiError && error.status === 401) {
        clearSession()
        return
      }
      setSessionError(error instanceof ApiError && error.code === 'network_error'
        ? 'Unable to reach the authentication service. Check your connection and try again.'
        : 'Unable to verify your session right now. Try again.')
      setStatus('error')
    })
    return () => { active = false }
  }, [checkAttempt, clearSession])

  const login = useCallback(async (input: LoginRequest) => {
    const result = await authApi.login(input)
    if (!result.csrf_token || !result.user) throw new ApiError(200, 'invalid_response')
    setCsrfToken(result.csrf_token)
    setUser(result.user)
    setSessionError(null)
    setStatus('authenticated')
  }, [])

  const logout = useCallback(() => {
    void authApi.logout().catch(() => undefined).finally(clearSession)
  }, [clearSession])

  const retrySessionCheck = useCallback(() => {
    setSessionError(null)
    setStatus('checking')
    setCheckAttempt((attempt) => attempt + 1)
  }, [])

  const value = useMemo<AuthContextValue>(() => ({ status, user, sessionError, login, logout, retrySessionCheck }),
    [status, user, sessionError, login, logout, retrySessionCheck])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, sessionError, retrySessionCheck, logout } = useAuth()
  const location = useLocation()
  const access = getRouteAccess(status, 'protected', location)
  if (access.type === 'loading') return <LoadingState label="Checking your session…" />
  if (access.type === 'retry') return <SessionCheckError message={sessionError ?? 'Unable to verify your session.'} onRetry={retrySessionCheck} onSignIn={logout} />
  if (access.type === 'redirect') return <Navigate to={access.to} replace state={{ from: access.from }} />
  return children
}

export function GuestOnly({ children }: { children: ReactNode }) {
  const { status, sessionError, retrySessionCheck, logout } = useAuth()
  const access = getRouteAccess(status, 'guest')
  if (access.type === 'loading') return <LoadingState label="Checking your session…" />
  if (access.type === 'retry') return <SessionCheckError message={sessionError ?? 'Unable to verify your session.'} onRetry={retrySessionCheck} onSignIn={logout} />
  return access.type === 'redirect' ? <Navigate to={access.to} replace /> : children
}

function SessionCheckError({ message, onRetry, onSignIn }: { message: string; onRetry: () => void; onSignIn: () => void }) {
  return <main className="grid min-h-screen place-items-center bg-background px-4"><section className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm"><h1 className="text-base font-semibold text-slate-900">Session check unavailable</h1><p role="alert" className="mt-2 text-sm text-slate-600">{message}</p><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={onSignIn}>Sign in</Button><Button onClick={onRetry}>Try again</Button></div></section></main>
}
