import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { LoadingState } from '@/components/data/States'
import { ApiError } from '@/lib/api-client'
import { authApi, type AuthUser, type LoginRequest } from '@/features/auth/auth-api'
import { AuthContext, type AuthContextValue, type AuthStatus, useAuth } from './auth-context'
import { getRouteAccess } from './route-access'

const TOKEN_KEY = 'apideck.access-token'
const EXPIRY_KEY = 'apideck.access-token-expires-at'

function readStoredSession() {
  try {
    const token = window.sessionStorage.getItem(TOKEN_KEY)
    const expiresAtValue = window.sessionStorage.getItem(EXPIRY_KEY)
    const expiresAt = expiresAtValue ? Number(expiresAtValue) : 0
    if (!token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
    return { token, expiresAt }
  } catch {
    return null
  }
}

function clearStoredSession() {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY)
    window.sessionStorage.removeItem(EXPIRY_KEY)
  } catch {
    // The in-memory session is still cleared if browser storage is unavailable.
  }
}

function saveStoredSession(token: string, expiresAt: number) {
  try {
    window.sessionStorage.setItem(TOKEN_KEY, token)
    window.sessionStorage.setItem(EXPIRY_KEY, String(expiresAt))
  } catch {
    clearStoredSession()
    throw new Error('This browser could not store the sign-in session. Enable session storage and try again.')
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialSession] = useState(readStoredSession)
  const [status, setStatus] = useState<AuthStatus>(() => initialSession ? 'checking' : 'unauthenticated')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [accessToken, setAccessToken] = useState<string | null>(initialSession?.token ?? null)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [checkAttempt, setCheckAttempt] = useState(0)
  const [expiresAt, setExpiresAt] = useState<number | null>(initialSession?.expiresAt ?? null)

  const clearSession = useCallback(() => {
    clearStoredSession()
    setExpiresAt(null)
    setUser(null)
    setAccessToken(null)
    setSessionError(null)
    setStatus('unauthenticated')
  }, [])

  useEffect(() => {
    let active = true
    const stored = checkAttempt === 0 ? initialSession : readStoredSession()
    if (!stored) {
      clearStoredSession()
      return () => { active = false }
    }

    void authApi.currentUser(stored.token).then(({ user: currentUser }) => {
      if (!active) return
      setUser(currentUser)
      setAccessToken(stored.token)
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
  }, [checkAttempt, clearSession, initialSession])

  useEffect(() => {
    if (status !== 'authenticated' || expiresAt === null) return
    const remaining = expiresAt - Date.now()
    const timeout = window.setTimeout(clearSession, Math.max(0, remaining))
    return () => window.clearTimeout(timeout)
  }, [clearSession, expiresAt, status])

  const login = useCallback(async (input: LoginRequest) => {
    const result = await authApi.login(input)
    if (result.token_type !== 'Bearer' || !result.access_token || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
      throw new ApiError(200, 'invalid_response')
    }
    const nextExpiresAt = Date.now() + result.expires_in * 1000
    saveStoredSession(result.access_token, nextExpiresAt)
    setExpiresAt(nextExpiresAt)
    setUser(result.user)
    setAccessToken(result.access_token)
    setSessionError(null)
    setStatus('authenticated')
  }, [])

  const retrySessionCheck = useCallback(() => {
    if (!readStoredSession()) {
      clearSession()
      return
    }
    setSessionError(null)
    setStatus('checking')
    setCheckAttempt((attempt) => attempt + 1)
  }, [clearSession])

  const value = useMemo<AuthContextValue>(() => ({
    status,
    accessToken,
    user,
    sessionError,
    login,
    logout: clearSession,
    retrySessionCheck,
  }), [accessToken, clearSession, login, retrySessionCheck, sessionError, status, user])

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
  return <main className="grid min-h-screen place-items-center bg-[#f5f7fa] px-4"><section className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm"><h1 className="text-base font-semibold text-slate-900">Session check unavailable</h1><p role="alert" className="mt-2 text-sm text-slate-600">{message}</p><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={onSignIn}>Sign in</Button><Button onClick={onRetry}>Try again</Button></div></section></main>
}
