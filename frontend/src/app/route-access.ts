import type { AuthStatus } from './auth-context'

export interface RouteLocation {
  pathname: string
  search?: string
  hash?: string
}

export type RouteAccess =
  | { type: 'render' }
  | { type: 'loading' }
  | { type: 'retry' }
  | { type: 'redirect'; to: string; from?: RouteLocation }

export function getRouteAccess(status: AuthStatus, route: 'protected' | 'guest', location?: RouteLocation): RouteAccess {
  if (status === 'checking') return { type: 'loading' }
  if (status === 'error') return { type: 'retry' }
  if (route === 'protected' && status === 'unauthenticated') {
    return { type: 'redirect', to: '/login', from: location }
  }
  if (route === 'guest' && status === 'authenticated') return { type: 'redirect', to: '/overview' }
  return { type: 'render' }
}
