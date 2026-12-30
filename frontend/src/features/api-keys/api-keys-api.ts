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
  list: (token: string, projectId: string) => apiRequest<ApiKeysResponse>(`/projects/${projectId}/keys`, { token }),
  create: (token: string, projectId: string, name: string) => apiRequest<IssuedApiKey>(`/projects/${projectId}/keys`, { method: 'POST', token, body: { name } }),
  rotate: (token: string, projectId: string, keyId: string, name: string) => apiRequest<IssuedApiKey>(`/projects/${projectId}/keys/${keyId}/rotate`, { method: 'POST', token, body: { name } }),
  revoke: (token: string, projectId: string, keyId: string) => apiRequest<void>(`/projects/${projectId}/keys/${keyId}`, { method: 'DELETE', token }),
}
