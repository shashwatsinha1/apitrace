import { apiRequest } from '@/lib/api-client'

export type AlertMetric = 'error_rate' | 'p95_latency'

export interface AlertRule {
  id: string
  project_id: string
  metric: AlertMetric
  threshold: number
  window_minutes: number
  minimum_request_count: number
  endpoint_method: string | null
  endpoint_route: string | null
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
  endpoint_method: string | null
  endpoint_route: string | null
  observed_value: number
  request_count: number
  triggered_at: string
  resolved_at: string | null
  resolved_reason: 'recovered' | 'disabled' | 'rule_deleted' | null
}

interface AlertListResponse { rules: AlertRule[]; events: AlertEvent[] }
interface AlertRuleResponse { rule: AlertRule }
export interface AlertEndpoint { method: string; route: string }

export const alertsApi = {
  list: (projectId: string) => apiRequest<AlertListResponse>(`/projects/${projectId}/alerts`),
  endpoints: (projectId: string) => apiRequest<{ endpoints: AlertEndpoint[] }>(`/projects/${projectId}/alert-endpoints`),
  create: (projectId: string, input: Pick<AlertRule, 'metric' | 'threshold' | 'window_minutes' | 'minimum_request_count'> & Partial<Pick<AlertRule, 'endpoint_method' | 'endpoint_route'>>) =>
    apiRequest<AlertRuleResponse>(`/projects/${projectId}/alerts`, { method: 'POST', body: input }),
  setEnabled: (projectId: string, ruleId: string, enabled: boolean) =>
    apiRequest<AlertRuleResponse>(`/projects/${projectId}/alerts/${ruleId}`, { method: 'PATCH', body: { enabled } }),
  remove: (projectId: string, ruleId: string) =>
    apiRequest<void>(`/projects/${projectId}/alerts/${ruleId}`, { method: 'DELETE' }),
}
