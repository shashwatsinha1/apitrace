export const LAST_DATA_WARNING_AFTER_MS = 24 * 60 * 60 * 1000

export type LastDataReceivedState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'empty' }
  | { kind: 'received'; at: string }

export type LastDataReceivedView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'empty'; message: 'No data received yet' }
  | { kind: 'recent'; elapsed: string }
  | { kind: 'stale'; elapsed: string }

export function getLastDataRefreshStartState(currentState: LastDataReceivedState, backgroundRefresh: boolean): LastDataReceivedState {
  return backgroundRefresh ? currentState : { kind: 'loading' }
}

export function getLastDataRefreshFailureState(
  lastSuccessfulState: LastDataReceivedState | null,
  message: string,
  backgroundRefresh: boolean,
): LastDataReceivedState {
  if (backgroundRefresh && lastSuccessfulState) return lastSuccessfulState
  return { kind: 'error', message }
}

export function formatElapsedTime(milliseconds: number) {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`

  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

export function getLastDataReceivedView(state: LastDataReceivedState, now = Date.now()): LastDataReceivedView {
  if (state.kind === 'loading') return state
  if (state.kind === 'error') return state
  if (state.kind === 'empty') return { kind: 'empty', message: 'No data received yet' }

  const timestamp = Date.parse(state.at)
  if (!Number.isFinite(timestamp)) return { kind: 'error', message: 'Could not load latest request time. Try again.' }

  const age = Math.max(0, now - timestamp)
  const elapsed = formatElapsedTime(age)
  return age >= LAST_DATA_WARNING_AFTER_MS ? { kind: 'stale', elapsed } : { kind: 'recent', elapsed }
}
