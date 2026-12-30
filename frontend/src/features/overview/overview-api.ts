import { apiRequest } from '@/lib/api-client'

export interface ProjectOverview {
  summary: {
    total_requests: number
    error_count: number
    error_rate: number
    average_latency_ms: number | null
  }
  hourly_requests: Array<{ hour: string; total: number; errors: number }>
  slowest_endpoints: Array<{ method: string; route: string; total: number; errors: number; avg_ms: number }>
}

export const overviewApi = {
  get: (token: string, projectId: string) => apiRequest<ProjectOverview>(`/projects/${projectId}/overview`, { token }),
}
