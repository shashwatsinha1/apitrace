import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { MethodBadge } from '@/components/data/StatusBadge'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/lib/api-client'
import type { TimeRange } from '@/app/workspace-ui'
import { endpointsApi, type EndpointMetrics } from './endpoints-api'

type SortField = 'requests' | 'errors' | 'error_rate' | 'avg_ms' | 'p50_ms' | 'p95_ms' | 'p99_ms' | 'endpoint'

const sortLabels: Record<SortField, string> = {
  requests: 'Request count', errors: 'Error count', error_rate: 'Error rate', avg_ms: 'Average latency',
  p50_ms: 'P50 latency', p95_ms: 'P95 latency', p99_ms: 'P99 latency', endpoint: 'Method and route',
}

const columns: DataColumn<EndpointMetrics>[] = [
  { key: 'endpoint', header: 'Endpoint', cell: (row) => <div className="flex items-center gap-2"><MethodBadge method={row.method} /><span className="font-mono text-[10px] text-slate-800">{row.route}</span></div> },
  { key: 'requests', header: 'Requests', className: 'text-right', cell: (row) => row.request_count.toLocaleString() },
  { key: 'errors', header: 'Errors', className: 'text-right', cell: (row) => row.error_count.toLocaleString() },
  { key: 'error_rate', header: 'Error rate', className: 'text-right', cell: (row) => `${row.error_rate.toFixed(2)}%` },
  { key: 'avg_ms', header: 'Average', className: 'text-right', cell: (row) => `${row.avg_ms.toFixed(1)} ms` },
  { key: 'p50_ms', header: 'P50', className: 'text-right', cell: (row) => `${row.p50_ms.toFixed(1)} ms` },
  { key: 'p95_ms', header: 'P95', className: 'text-right', cell: (row) => `${row.p95_ms.toFixed(1)} ms` },
  { key: 'p99_ms', header: 'P99', className: 'text-right', cell: (row) => `${row.p99_ms.toFixed(1)} ms` },
]

export function EndpointsPage() {
  const { projectId, projects, projectsLoading, timeRange } = useWorkspaceUI()
  const projectName = projects.find((project) => project.id === projectId)?.name ?? 'Selected project'
  if (!projectId) return <><SectionHeader title="Endpoints" description="Route-level performance for the selected project." />{projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="No project selected" description="Create or select a project to see endpoint performance." /></Card>}</>
  return <EndpointsForProject key={`${projectId}:${timeRange}`} projectId={projectId} projectName={projectName} range={timeRange} />
}

function EndpointsForProject({ projectId, projectName, range }: { projectId: string; projectName: string; range: TimeRange }) {
  const { accessToken } = useAuth()
  const [endpoints, setEndpoints] = useState<EndpointMetrics[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<SortField>('requests')
  const [descending, setDescending] = useState(true)
  const [retryCount, setRetryCount] = useState(0)

  const load = useCallback(async () => {
    if (!accessToken) return
    setLoading(true); setError(null)
    try { setEndpoints((await endpointsApi.list(accessToken, projectId, range)).endpoints) }
    catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'network_error' ? 'Could not reach the endpoints service. Check your connection and try again.' : 'Could not load endpoint metrics. Try again.')
    } finally { setLoading(false) }
  }, [accessToken, projectId, range])

  useEffect(() => { void Promise.resolve().then(load) }, [load, retryCount])

  const rows = useMemo(() => endpoints
    .filter((endpoint) => `${endpoint.route} ${endpoint.method}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const comparison = sortBy === 'endpoint'
        ? `${a.method} ${a.route}`.localeCompare(`${b.method} ${b.route}`)
        : Number(a[sortBy === 'requests' ? 'request_count' : sortBy === 'errors' ? 'error_count' : sortBy]) - Number(b[sortBy === 'requests' ? 'request_count' : sortBy === 'errors' ? 'error_count' : sortBy])
      return descending ? -comparison : comparison
    }), [descending, endpoints, search, sortBy])

  return <>
    <SectionHeader title="Endpoints" description={`${projectName} · ${range} · request count, errors, and response latency by method and route.`} />
    {error && <div role="alert" className="mb-3 flex items-center justify-between rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><span>{error}</span><Button size="sm" variant="ghost" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div>}
    <div className="mb-3 flex flex-wrap items-center gap-2"><div className="relative w-full max-w-xs"><Search className="absolute left-2.5 top-2.5 size-3.5 text-slate-400" /><Input className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter endpoints…" aria-label="Filter endpoints" /></div><label className="flex items-center gap-2 text-[10px] text-slate-500">Sort by<Select value={sortBy} onValueChange={(value) => setSortBy(value as SortField)}><SelectTrigger className="h-8 w-40 text-[10px]" aria-label="Sort endpoints"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(sortLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></label><Button size="sm" variant="secondary" aria-label={descending ? 'Sort ascending' : 'Sort descending'} onClick={() => setDescending((value) => !value)}>{descending ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />}{descending ? 'Descending' : 'Ascending'}</Button><span className="ml-auto text-[10px] text-slate-500">{rows.length} endpoints</span></div>
    <Card>{loading && endpoints.length === 0 ? <LoadingState label="Loading endpoint metrics…" /> : error && endpoints.length === 0 ? <ErrorState title="Endpoints unavailable" description={error} /> : rows.length === 0 ? <EmptyState title={search ? 'No matching endpoints' : 'No endpoint data yet'} description={search ? 'Try changing the route or method filter.' : `No requests were recorded for ${projectName} in the ${range.toLowerCase()} range.`} /> : <DataTable columns={columns} rows={rows} rowKey={(row) => `${row.method}:${row.route}`} />}</Card>
    {loading && endpoints.length > 0 && <p className="mt-2 text-right text-[10px] text-slate-500">Refreshing endpoint metrics…</p>}
  </>
}
