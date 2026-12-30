import type { EndpointPreview, ProjectPreview, RequestPreview } from '@/types/observability'

// All values in this file are illustrative UI fixtures. They are not read from the backend.
export const PREVIEW_WORKSPACE = { name: 'Acme Corporation', initials: 'AC' }
export const PREVIEW_PROJECTS = [
  { id: 'proj-payments', name: 'Payments API' },
  { id: 'proj-identity', name: 'Identity Gateway' },
  { id: 'proj-notifications', name: 'Notifications' },
]

export const MOCK_OVERVIEW_METRICS = [
  { label: 'Total Requests', value: '1.28M', icon: 'activity', detail: 'Illustrative preview value' },
  { label: 'Error Rate', value: '0.42%', icon: 'circle-alert', detail: 'Illustrative preview value' },
  { label: 'Average Latency', value: '84 ms', icon: 'timer', detail: 'Illustrative preview value' },
  { label: 'P95 Latency', value: '212 ms', icon: 'gauge', detail: 'Illustrative preview value' },
]

export const MOCK_VOLUME_POINTS = [31, 40, 35, 49, 42, 56, 48, 63, 50, 60, 54, 72, 59, 66, 54, 79, 63, 72, 58, 74, 66, 86, 70, 82]
export const MOCK_VOLUME_SUMMARY = { peak: '86.2k req / 5m', average: '54.8k req / 5m', ticks: ['80k', '60k', '40k', '20k'], times: ['00:00', '06:00', '12:00', '18:00', 'Now'] }

export const MOCK_STATUS_DISTRIBUTION = [
  { label: '2xx Success', value: '96.8%', count: '1,239,442', color: '#26a879' },
  { label: '4xx Client error', value: '2.7%', count: '34,577', color: '#e9a63b' },
  { label: '5xx Server error', value: '0.5%', count: '6,401', color: '#dd6270' },
]
export const MOCK_STATUS_OVERVIEW = { requestCount: '1.28M', successEnd: 96.8, clientErrorEnd: 99.5 }
export const MOCK_ALERT_SUMMARY = [
  { value: '2', label: 'Active rules' },
  { value: '1', label: 'Needs attention' },
  { value: '0', label: 'Open incidents' },
]
export const MOCK_PROJECT_SUMMARY = [
  { value: '3', label: 'Projects' },
  { value: '2', label: 'Healthy' },
  { value: '2', label: 'Environments' },
]

export const MOCK_ENDPOINTS: EndpointPreview[] = [
  { method: 'GET', route: '/v1/orders/:id', requests: 284120, errorRate: '0.12%', averageLatency: '72 ms', p95Latency: '184 ms', trend: 'down' },
  { method: 'POST', route: '/v1/checkout/sessions', requests: 182504, errorRate: '0.38%', averageLatency: '128 ms', p95Latency: '310 ms', trend: 'up' },
  { method: 'GET', route: '/v1/customers/:id', requests: 142980, errorRate: '0.06%', averageLatency: '54 ms', p95Latency: '142 ms', trend: 'flat' },
  { method: 'PATCH', route: '/v1/orders/:id', requests: 76231, errorRate: '0.81%', averageLatency: '96 ms', p95Latency: '268 ms', trend: 'up' },
]

export const MOCK_REQUESTS: RequestPreview[] = [
  { id: 'req_8c2fa1', method: 'GET', route: '/v1/orders/:id', status: 200, latency: '46 ms', region: 'us-east-1', ago: '12 sec ago', traceId: 'tr_0194f0a8d...' },
  { id: 'req_7b01d9', method: 'POST', route: '/v1/checkout/sessions', status: 201, latency: '182 ms', region: 'us-east-1', ago: '28 sec ago', traceId: 'tr_0194f09cc...' },
  { id: 'req_44e3bc', method: 'PATCH', route: '/v1/orders/:id', status: 500, latency: '1.24 s', region: 'eu-west-1', ago: '41 sec ago', traceId: 'tr_0194f08b2...' },
  { id: 'req_3af072', method: 'GET', route: '/v1/customers/:id', status: 200, latency: '31 ms', region: 'us-west-2', ago: '1 min ago', traceId: 'tr_0194f06e1...' },
  { id: 'req_2d19ab', method: 'POST', route: '/v1/checkout/sessions', status: 422, latency: '64 ms', region: 'eu-west-1', ago: '2 min ago', traceId: 'tr_0194f050a...' },
  { id: 'req_11b7e4', method: 'GET', route: '/v1/orders/:id', status: 200, latency: '58 ms', region: 'us-east-1', ago: '2 min ago', traceId: 'tr_0194f032d...' },
]

export const MOCK_PROJECTS: ProjectPreview[] = [
  { id: 'prj_01HQ8J7M2K', name: 'Payments API', environment: 'Production', region: 'us-east-1', status: 'healthy', created: 'Mar 14, 2025', keyStatus: 'Active' },
  { id: 'prj_01HQ8J9Q1A', name: 'Identity Gateway', environment: 'Production', region: 'eu-west-1', status: 'warning', created: 'Feb 28, 2025', keyStatus: 'Active' },
  { id: 'prj_01HQ8K0W4T', name: 'Notifications', environment: 'Staging', region: 'us-west-2', status: 'healthy', created: 'Feb 12, 2025', keyStatus: 'No key' },
]

export const MOCK_ALERT_RULES = [
  { id: 'alr_01', name: 'Elevated error rate', condition: 'Error rate > 2% for 5 minutes', scope: 'All endpoints', channel: 'Email', status: 'active' as const },
  { id: 'alr_02', name: 'High p95 latency', condition: 'P95 latency > 500 ms for 10 minutes', scope: '/v1/checkout/*', channel: 'Slack', status: 'active' as const },
  { id: 'alr_03', name: 'No traffic detected', condition: 'No requests for 15 minutes', scope: 'Payments API', channel: 'Email', status: 'warning' as const },
]

export const MOCK_API_KEYS = [
  { id: 'key_01', name: 'Production SDK', prefix: 'ad_live_4f8a••••', project: 'Payments API', created: 'Mar 14, 2025', lastUsed: '2 min ago', status: 'active' as const },
  { id: 'key_02', name: 'Staging integration', prefix: 'ad_live_9d31••••', project: 'Identity Gateway', created: 'Feb 28, 2025', lastUsed: '1 hr ago', status: 'active' as const },
  { id: 'key_03', name: 'Legacy worker', prefix: 'ad_live_72bc••••', project: 'Payments API', created: 'Jan 09, 2025', lastUsed: 'Mar 22, 2025', status: 'revoked' as const },
]
