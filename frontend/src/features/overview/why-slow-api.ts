import type { TimeRange } from '@/app/workspace-ui'
import { apiRequest } from '@/lib/api-client'

export interface SlowerEndpoint {
  method: string
  route: string
  request_count_before: number
  request_count_now: number
  p95_before_ms: number
  p95_now_ms: number
  p95_change_percent: number
  error_rate_before: number
  error_rate_now: number
  errors_also_rose: boolean
  rise_started_at: string | null
  rise_after_deploy_version: string | null
}

export interface WhySlowResponse {
  range: TimeRange
  eligible_endpoint_count: number
  slower_endpoints: SlowerEndpoint[]
}

export const whySlowApi = {
  get: (projectId: string, range: TimeRange) => {
    const query = new URLSearchParams({ range })
    return apiRequest<WhySlowResponse>(`/projects/${projectId}/why-slow?${query}`)
  },
}
