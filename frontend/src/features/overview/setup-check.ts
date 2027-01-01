import { formatElapsedTime, LAST_DATA_WARNING_AFTER_MS } from './last-data-received.ts'

export type SetupConnectionResult =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'recent'; receivedAt: string; elapsed: string }
  | { kind: 'stale'; receivedAt: string; elapsed: string }

export const SETUP_PANEL_DEFAULT_COLLAPSED = true

export function getSetupPanelCollapsedAfterFailure(currentCollapsed: boolean): boolean {
  return currentCollapsed
}

export function getSetupPanelCollapsedAfterCheck(
  result: SetupConnectionResult,
  manuallyToggled: boolean,
  currentCollapsed: boolean,
): boolean {
  if (manuallyToggled || result.kind === 'invalid') return currentCollapsed
  return result.kind !== 'empty'
}

export function getSetupConnectionResult(latestRequest: { created_at: string } | undefined, now = Date.now()): SetupConnectionResult {
  if (!latestRequest) return { kind: 'empty' }

  const receivedAt = Date.parse(latestRequest.created_at)
  if (!Number.isFinite(receivedAt)) return { kind: 'invalid' }

  const age = Math.max(0, now - receivedAt)
  const result = { receivedAt: latestRequest.created_at, elapsed: formatElapsedTime(age) }
  return age >= LAST_DATA_WARNING_AFTER_MS ? { kind: 'stale', ...result } : { kind: 'recent', ...result }
}
