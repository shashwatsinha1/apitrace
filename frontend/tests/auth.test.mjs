import assert from 'node:assert/strict'
import test from 'node:test'
import { authApi } from '../src/features/auth/auth-api.ts'
import { ApiError } from '../src/lib/api-client.ts'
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

test('login and current-user requests use the bearer token contract', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/login')) return Response.json({ token_type: 'Bearer', access_token: 'opaque-test-token', expires_in: 900, user: { id: '42', name: 'Test User', email: 'user@example.test', created_at: 'now' } })
    return Response.json({ user: { id: '42', name: 'Test User', email: 'user@example.test', created_at: 'now', updated_at: 'now' } })
  }

  try {
    const login = await authApi.login({ email: 'user@example.test', password: 'a-long-password' })
    const current = await authApi.currentUser(login.access_token)
    assert.equal(login.expires_in, 900)
    assert.equal(calls[0].url, '/v1/auth/login')
    assert.equal(calls[1].url, '/v1/auth/me')
    assert.equal(calls[1].options.headers.get('Authorization'), 'Bearer opaque-test-token')
    assert.equal(current.user.email, 'user@example.test')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('API failures retain backend error code and handle network errors', async () => {
  globalThis.fetch = async () => Response.json({ error: 'invalid_credentials' }, { status: 401 })
  try {
    await assert.rejects(authApi.login({ email: 'user@example.test', password: 'wrong' }), (error) => error instanceof ApiError && error.status === 401 && error.code === 'invalid_credentials')
    globalThis.fetch = async () => { throw new Error('offline') }
    await assert.rejects(authApi.currentUser('token'), (error) => error instanceof ApiError && error.status === 0 && error.code === 'network_error')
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
