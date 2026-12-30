import { apiRequest } from '@/lib/api-client'

export interface ApiKeyRecord {
  id: string
  project_id: string
  name: string
  key_prefix: string
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface IssuedApiKey extends Omit<ApiKeyRecord, 'last_used_at' | 'revoked_at'> {
  api_key: string
}

interface ApiKeysResponse { api_keys: ApiKeyRecord[] }

export const apiKeysApi = {
  list: (projectId: string) => apiRequest<ApiKeysResponse>(`/projects/${projectId}/keys`),
  create: (projectId: string, name: string) => apiRequest<IssuedApiKey>(`/projects/${projectId}/keys`, { method: 'POST', body: { name } }),
  rotate: (projectId: string, keyId: string, name: string) => apiRequest<IssuedApiKey>(`/projects/${projectId}/keys/${keyId}/rotate`, { method: 'POST', body: { name } }),
  revoke: (projectId: string, keyId: string) => apiRequest<void>(`/projects/${projectId}/keys/${keyId}`, { method: 'DELETE' }),
}
