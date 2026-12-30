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
  list: (token: string) => apiRequest<ProjectsResponse>('/projects', { token }),
  get: (token: string, id: string) => apiRequest<ProjectResponse>(`/projects/${id}`, { token }),
  create: (token: string, name: string) => apiRequest<ProjectResponse>('/projects', { method: 'POST', token, body: { name } }),
  rename: (token: string, id: string, name: string) => apiRequest<ProjectResponse>(`/projects/${id}`, { method: 'PATCH', token, body: { name } }),
  remove: (token: string, id: string) => apiRequest<void>(`/projects/${id}`, { method: 'DELETE', token }),
}
