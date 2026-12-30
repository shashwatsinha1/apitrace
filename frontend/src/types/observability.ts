export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type ProjectStatus = 'healthy' | 'warning' | 'critical'

export interface EndpointPreview {
  method: HttpMethod
  route: string
  requests: number
  errorRate: string
  averageLatency: string
  p95Latency: string
  trend: 'up' | 'down' | 'flat'
}

export interface RequestPreview {
  id: string
  method: HttpMethod
  route: string
  status: number
  latency: string
  region: string
  ago: string
  traceId: string
}

export interface ProjectPreview {
  id: string
  name: string
  environment: string
  region: string
  status: ProjectStatus
  created: string
  keyStatus: 'Active' | 'No key'
}
