import type { TimeRange } from '@/app/workspace-ui'
import { apiRequest } from '@/lib/api-client'

export interface EndpointMetrics {
  method: string
  route: string
  request_count: number
  error_count: number
  error_rate: number
  avg_ms: number
  p50_ms: number
  p95_ms: number
  p99_ms: number
}

interface EndpointsResponse {
  range: TimeRange
  endpoints: EndpointMetrics[]
}

export const endpointsApi = {
  list: (token: string, projectId: string, range: TimeRange) => {
    const query = new URLSearchParams({ range })
    return apiRequest<EndpointsResponse>(`/projects/${projectId}/endpoints?${query}`, { token })
  },
}
