import assert from 'node:assert/strict'
import test from 'node:test'
import { getLastDataReceivedView, getLastDataRefreshFailureState, getLastDataRefreshStartState, LAST_DATA_WARNING_AFTER_MS } from '../src/features/overview/last-data-received.ts'

test('last data indicator keeps loading and fetch failures out of the no-data state', () => {
  assert.deepEqual(getLastDataReceivedView({ kind: 'loading' }), { kind: 'loading' })
  assert.deepEqual(getLastDataReceivedView({ kind: 'error', message: 'Could not load latest request time. Try again.' }), {
    kind: 'error', message: 'Could not load latest request time. Try again.',
  })
})

test('last data indicator distinguishes an empty project from a project with requests', () => {
  assert.deepEqual(getLastDataReceivedView({ kind: 'empty' }), { kind: 'empty', message: 'No data received yet' })
  assert.deepEqual(getLastDataReceivedView({ kind: 'received', at: '2026-12-31T23:59:30.000Z' }, Date.parse('2027-01-01T00:00:00.000Z')),
    { kind: 'recent', elapsed: 'just now' })
})

test('last data indicator warns at 24 hours and reports the elapsed time', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z')
  assert.deepEqual(getLastDataReceivedView({ kind: 'received', at: new Date(now - LAST_DATA_WARNING_AFTER_MS).toISOString() }, now),
    { kind: 'stale', elapsed: '1 day ago' })
})

test('failed background refresh keeps the last successful indicator state', () => {
  const lastSuccessful = { kind: 'received', at: '2026-12-31T23:59:30.000Z' }
  assert.deepEqual(getLastDataRefreshStartState(lastSuccessful, true), lastSuccessful)
  assert.deepEqual(getLastDataRefreshStartState(lastSuccessful, false), { kind: 'loading' })
  assert.deepEqual(getLastDataRefreshFailureState(lastSuccessful, 'Request failed', true), lastSuccessful)
  assert.deepEqual(getLastDataRefreshFailureState(lastSuccessful, 'Request failed', false), {
    kind: 'error', message: 'Request failed',
  })
  assert.deepEqual(getLastDataRefreshFailureState(null, 'Request failed', true), {
    kind: 'error', message: 'Request failed',
  })
})

