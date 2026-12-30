import { createContext, useContext } from 'react'
import type { AuthUser, LoginRequest } from '@/features/auth/auth-api'

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated' | 'error'

export interface AuthContextValue {
  status: AuthStatus
  user: AuthUser | null
  accessToken: string | null
  sessionError: string | null
  login: (input: LoginRequest) => Promise<void>
  logout: () => void
  retrySessionCheck: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used within AuthProvider')
  return value
}
