import { apiRequest } from '../../lib/api-client.ts'

export interface AuthUser {
  id: string
  name: string
  email: string
  created_at: string
  updated_at?: string
}

export interface SignupRequest {
  name: string
  email: string
  password: string
}

export interface LoginRequest {
  email: string
  password: string
}

export interface SignupResponse {
  user: AuthUser
}

export interface LoginResponse {
  csrf_token: string
  user: AuthUser
}

export interface CurrentUserResponse {
  csrf_token: string | null
  user: AuthUser
}

export const authApi = {
  signup: (input: SignupRequest) => apiRequest<SignupResponse>('/auth/signup', { method: 'POST', body: input }),
  login: (input: LoginRequest) => apiRequest<LoginResponse>('/auth/login', { method: 'POST', body: input }),
  currentUser: () => apiRequest<CurrentUserResponse>('/auth/me'),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
}
