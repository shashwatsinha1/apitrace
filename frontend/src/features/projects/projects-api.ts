import { apiRequest } from '@/lib/api-client'

export interface Project {
  id: string
  user_id: string
  name: string
  created_at: string
  updated_at: string
}

interface ProjectsResponse { projects: Project[] }
interface ProjectResponse { project: Project }

export const projectsApi = {
  list: () => apiRequest<ProjectsResponse>('/projects'),
  get: (id: string) => apiRequest<ProjectResponse>(`/projects/${id}`),
  create: (name: string) => apiRequest<ProjectResponse>('/projects', { method: 'POST', body: { name } }),
  rename: (id: string, name: string) => apiRequest<ProjectResponse>(`/projects/${id}`, { method: 'PATCH', body: { name } }),
  remove: (id: string) => apiRequest<void>(`/projects/${id}`, { method: 'DELETE' }),
  slackWebhookStatus: (id: string) => apiRequest<{ configured: boolean }>(`/projects/${id}/slack-webhook`),
  setSlackWebhook: (id: string, url: string) => apiRequest<{ configured: boolean }>(`/projects/${id}/slack-webhook`, { method: 'PUT', body: { url } }),
  removeSlackWebhook: (id: string) => apiRequest<{ configured: boolean }>(`/projects/${id}/slack-webhook`, { method: 'DELETE' }),
  testSlackWebhook: (id: string) => apiRequest<{ success: boolean }>(`/projects/${id}/slack-webhook/test`, { method: 'POST', body: {} }),
}
