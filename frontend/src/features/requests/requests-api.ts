import { apiRequest } from '@/lib/api-client'

export interface RequestLog {
  id: string
  method: string
  route: string
  status_code: number
  response_time_ms: number
  created_at: string
}

export interface RequestLogFilters {
  page: number
  method: string
  status: string
  route: string
}

export interface RequestLogsPage {
  requests: RequestLog[]
  page: number
  page_size: number
  total: number
  total_pages: number
}

export const requestsApi = {
  list: (token: string, projectId: string, filters: RequestLogFilters) => {
    const query = new URLSearchParams({ page: String(filters.page) })
    if (filters.method) query.set('method', filters.method)
    if (filters.status) query.set('status', filters.status)
    if (filters.route) query.set('route', filters.route)
    return apiRequest<RequestLogsPage>(`/projects/${projectId}/requests?${query}`, { token })
  },
}
