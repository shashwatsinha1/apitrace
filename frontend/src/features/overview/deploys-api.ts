import type { TimeRange } from '@/app/workspace-ui'
import { apiRequest } from '@/lib/api-client'
import type { DeployMarker } from './deploy-markers'

export const deploysApi = {
  list: (projectId: string, range: TimeRange) => {
    const query = new URLSearchParams({ range })
    return apiRequest<{ range: TimeRange; deploys: DeployMarker[] }>(`/projects/${projectId}/deploys?${query}`)
  },
}
