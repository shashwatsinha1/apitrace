import { apiRequest } from '@/lib/api-client'

export type AlertMetric = 'error_rate' | 'p95_latency'

export interface AlertRule {
  id: string
  project_id: string
  metric: AlertMetric
  threshold: number
  window_minutes: number
  minimum_request_count: number
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface AlertEvent {
  id: string
  rule_id: string | null
  metric: AlertMetric
  threshold: number
  window_minutes: number
  minimum_request_count: number
  observed_value: number
  request_count: number
  triggered_at: string
  resolved_at: string | null
  resolved_reason: 'recovered' | 'disabled' | 'rule_deleted' | null
}

interface AlertListResponse { rules: AlertRule[]; events: AlertEvent[] }
interface AlertRuleResponse { rule: AlertRule }

export const alertsApi = {
  list: (token: string, projectId: string) => apiRequest<AlertListResponse>(`/projects/${projectId}/alerts`, { token }),
  create: (token: string, projectId: string, input: Pick<AlertRule, 'metric' | 'threshold' | 'window_minutes' | 'minimum_request_count'>) =>
    apiRequest<AlertRuleResponse>(`/projects/${projectId}/alerts`, { method: 'POST', token, body: input }),
  setEnabled: (token: string, projectId: string, ruleId: string, enabled: boolean) =>
    apiRequest<AlertRuleResponse>(`/projects/${projectId}/alerts/${ruleId}`, { method: 'PATCH', token, body: { enabled } }),
  remove: (token: string, projectId: string, ruleId: string) =>
    apiRequest<void>(`/projects/${projectId}/alerts/${ruleId}`, { method: 'DELETE', token }),
}
