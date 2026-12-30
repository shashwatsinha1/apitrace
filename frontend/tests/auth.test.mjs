import assert from 'node:assert/strict'
import test from 'node:test'
import { authApi } from '../src/features/auth/auth-api.ts'
import { ApiError, apiRequest, setCsrfToken, setUnauthorizedHandler } from '../src/lib/api-client.ts'
import { validateLogin, validateSignup } from '../src/features/auth/validation.ts'
import { getRouteAccess } from '../src/app/route-access.ts'

const originalFetch = globalThis.fetch

test('signup sends the backend contract and returns its user response', async () => {
  let received
  globalThis.fetch = async (url, options) => {
    received = { url, options }
    return Response.json({ user: { id: '42', name: 'Test User', email: 'user@example.test', created_at: '2026-01-01T00:00:00.000Z' } }, { status: 201 })
  }

  try {
    const result = await authApi.signup({ name: 'Test User', email: 'user@example.test', password: 'a-long-password' })
    assert.equal(received.url, '/v1/auth/signup')
    assert.equal(received.options.method, 'POST')
    assert.equal(received.options.headers.get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(received.options.body), { name: 'Test User', email: 'user@example.test', password: 'a-long-password' })
    assert.equal(result.user.id, '42')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('login and current-user requests use same-origin cookie credentials', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/login')) return Response.json({ csrf_token: 'csrf-test-token', user: { id: '42', name: 'Test User', email: 'user@example.test', created_at: 'now' } })
    return Response.json({ csrf_token: 'csrf-test-token', user: { id: '42', name: 'Test User', email: 'user@example.test', created_at: 'now', updated_at: 'now' } })
  }

  try {
    const login = await authApi.login({ email: 'user@example.test', password: 'a-long-password' })
    const current = await authApi.currentUser()
    assert.equal(login.csrf_token, 'csrf-test-token')
    assert.equal(calls[0].url, '/v1/auth/login')
    assert.equal(calls[1].url, '/v1/auth/me')
    assert.equal(calls[1].options.credentials, 'include')
    assert.equal(calls[1].options.headers.get('Authorization'), null)
    assert.equal(current.user.email, 'user@example.test')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('state-changing API calls carry only the in-memory CSRF token with cookies', async () => {
  let received
  setCsrfToken('csrf-test-token')
  globalThis.fetch = async (_url, options) => {
    received = options
    return Response.json({ ok: true })
  }
  try {
    await apiRequest('/projects/1', { method: 'POST', body: { name: 'demo' } })
    assert.equal(received.credentials, 'include')
    assert.equal(received.headers.get('X-CSRF-Token'), 'csrf-test-token')
    assert.equal(received.headers.get('Authorization'), null)
  } finally {
    setCsrfToken(null)
    globalThis.fetch = originalFetch
  }
})

test('data-request 401 clears the active session while login errors stay local to the form', async () => {
  let cleared = 0
  setUnauthorizedHandler(() => { cleared += 1 })
  globalThis.fetch = async () => Response.json({ error: 'unauthorized' }, { status: 401 })
  try {
    await assert.rejects(apiRequest('/projects'), (error) => error instanceof ApiError && error.status === 401)
    assert.equal(cleared, 1)
    await assert.rejects(authApi.login({ email: 'user@example.test', password: 'wrong' }), (error) => error instanceof ApiError && error.status === 401)
    assert.equal(cleared, 1)
  } finally {
    setUnauthorizedHandler(null)
    globalThis.fetch = originalFetch
  }
})

test('API failures retain backend error code and handle network errors', async () => {
  globalThis.fetch = async () => Response.json({ error: 'invalid_credentials' }, { status: 401 })
  try {
    await assert.rejects(authApi.login({ email: 'user@example.test', password: 'wrong' }), (error) => error instanceof ApiError && error.status === 401 && error.code === 'invalid_credentials')
    globalThis.fetch = async () => { throw new Error('offline') }
    await assert.rejects(authApi.currentUser(), (error) => error instanceof ApiError && error.status === 0 && error.code === 'network_error')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('signup validation matches name, email, and password backend limits', () => {
  assert.deepEqual(validateSignup(' ', 'invalid', 'short', 'different'), {
    name: 'Enter a name between 1 and 100 characters.',
    email: 'Enter a valid email address.',
    password: 'Use at least 12 characters.',
    confirmPassword: 'Passwords do not match.',
  })
  assert.deepEqual(validateSignup('Test User', 'user@example.test', 'correct horse battery staple', 'correct horse battery staple'), {})
  assert.ok(validateSignup('Test', 'user@example.test', 'a'.repeat(71) + '😀', 'a'.repeat(71) + '😀').password)
})

test('login validation requires an email and password without weakening backend byte limit', () => {
  assert.equal(validateLogin('user@example.test', 'valid-password').email, undefined)
  assert.ok(validateLogin('user@example.test', '😀'.repeat(19)).password)
  assert.ok(validateLogin('', '').email)
})

test('route access protects dashboard routes, preserves destinations, and redirects authenticated guests', () => {
  const from = { pathname: '/settings', search: '?tab=profile', hash: '#account' }
  assert.deepEqual(getRouteAccess('unauthenticated', 'protected', from), { type: 'redirect', to: '/login', from })
  assert.deepEqual(getRouteAccess('authenticated', 'protected', from), { type: 'render' })
  assert.deepEqual(getRouteAccess('authenticated', 'guest'), { type: 'redirect', to: '/overview' })
  assert.deepEqual(getRouteAccess('unauthenticated', 'guest'), { type: 'render' })
  assert.deepEqual(getRouteAccess('checking', 'protected', from), { type: 'loading' })
  assert.deepEqual(getRouteAccess('error', 'guest'), { type: 'retry' })
})
