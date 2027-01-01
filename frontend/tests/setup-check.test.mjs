import assert from 'node:assert/strict'
import test from 'node:test'
import { getSetupConnectionResult } from '../src/features/overview/setup-check.ts'

test('connection check distinguishes no requests from recently received data', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z')
  assert.deepEqual(getSetupConnectionResult(undefined, now), { kind: 'empty' })
  assert.deepEqual(getSetupConnectionResult({ created_at: '2026-12-31T23:59:30.000Z' }, now), {
    kind: 'recent', receivedAt: '2026-12-31T23:59:30.000Z', elapsed: 'just now',
  })
})

test('connection check reports the timestamp and flags data older than 24 hours', () => {
  const now = Date.parse('2027-01-01T00:00:00.000Z')
  assert.deepEqual(getSetupConnectionResult({ created_at: '2026-12-30T23:00:00.000Z' }, now), {
    kind: 'stale', receivedAt: '2026-12-30T23:00:00.000Z', elapsed: '1 day ago',
  })
})

test('connection check rejects an invalid latest-request timestamp', () => {
  assert.deepEqual(getSetupConnectionResult({ created_at: 'not-a-time' }), { kind: 'invalid' })
})
