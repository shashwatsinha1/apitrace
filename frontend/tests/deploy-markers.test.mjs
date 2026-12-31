import assert from 'node:assert/strict'
import test from 'node:test'
import { deployMarkerTooltip, deployMarkerVersionLabel } from '../src/features/overview/deploy-markers.ts'

test('deploy chart labels use seven characters for full Git SHAs and at most twelve otherwise', () => {
  assert.equal(deployMarkerVersionLabel('0123456789abcdef0123456789abcdef01234567'), '0123456')
  assert.equal(deployMarkerVersionLabel('release-2026-12'), 'release-202…')
  assert.equal(deployMarkerVersionLabel('v1.2.3'), 'v1.2.3')
})

test('deploy marker tooltip retains the full version and note', () => {
  assert.equal(deployMarkerTooltip({ id: '1', version: '0123456789abcdef0123456789abcdef01234567', note: 'production rollout', deployed_at: '2026-04-03T12:00:00Z' }),
    'Version: 0123456789abcdef0123456789abcdef01234567\nNote: production rollout')
  assert.equal(deployMarkerTooltip({ id: '2', version: 'v1', note: null, deployed_at: '2026-04-03T12:00:00Z' }), 'Version: v1\nNote: No note')
})
