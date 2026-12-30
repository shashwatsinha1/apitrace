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
  token_type: 'Bearer'
  access_token: string
  expires_in: number
  user: AuthUser
}

export interface CurrentUserResponse {
  user: AuthUser
}

export const authApi = {
  signup: (input: SignupRequest) => apiRequest<SignupResponse>('/auth/signup', { method: 'POST', body: input }),
  login: (input: LoginRequest) => apiRequest<LoginResponse>('/auth/login', { method: 'POST', body: input }),
  currentUser: (token: string) => apiRequest<CurrentUserResponse>('/auth/me', { token }),
}
