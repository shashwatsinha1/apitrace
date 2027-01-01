import { apiRequest } from '@/lib/api-client'

export interface Monitor {
  id: string
  url: string
  interval_seconds: number
  status: 'unknown' | 'up' | 'down'
  last_checked_at?: string | null
  uptime_24h?: number | null
  uptime_7d?: number | null
  uptime_30d?: number | null
}

export const uptimeApi = {
  list: (projectId: string) => apiRequest<{ monitors: Monitor[] }>(`/projects/${projectId}/monitors`),
  create: (projectId: string, url: string, interval_seconds: number) => apiRequest<{ monitor: Monitor }>(`/projects/${projectId}/monitors`, { method: 'POST', body: { url, interval_seconds } }),
  remove: (projectId: string, id: string) => apiRequest<void>(`/projects/${projectId}/monitors/${id}`, { method: 'DELETE' }),
}
