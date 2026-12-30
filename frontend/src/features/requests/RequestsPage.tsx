import { useEffect, useState } from 'react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { MethodBadge, StatusBadge } from '@/components/data/StatusBadge'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/lib/api-client'
import { requestsApi, type RequestLog, type RequestLogsPage } from './requests-api'

const columns: DataColumn<RequestLog>[] = [
  { key: 'time', header: 'Time', cell: (row) => <span className="text-slate-500">{new Date(row.created_at).toLocaleString()}</span> },
  { key: 'method', header: 'Method', cell: (row) => <MethodBadge method={row.method} /> },
  { key: 'route', header: 'Endpoint', cell: (row) => <span className="font-mono text-[10px]">{row.route}</span> },
  { key: 'status', header: 'Status', cell: (row) => <StatusBadge status={row.status_code >= 500 ? 'critical' : row.status_code >= 400 ? 'warning' : 'healthy'} label={String(row.status_code)} /> },
  { key: 'latency', header: 'Latency', cell: (row) => `${row.response_time_ms.toFixed(1)} ms` },
  { key: 'id', header: 'Request ID', cell: (row) => <span className="font-mono text-[9px] text-slate-400">{row.id}</span> },
]

export function RequestsPage() {
  const { projectId, projects, projectsLoading } = useWorkspaceUI()
  if (!projectId) return <><SectionHeader title="Request explorer" description="Search and inspect request logs for the selected project." />{projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="No project selected" description="Create or select a project to browse its request logs." /></Card>}</>
  return <ProjectRequests key={projectId} projectId={projectId} projectName={projects.find((project) => project.id === projectId)?.name ?? 'Selected project'} />
}

function ProjectRequests({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { status: authStatus } = useAuth()
  const [method, setMethod] = useState('all')
  const [status, setStatus] = useState('')
  const [route, setRoute] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<RequestLogsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (authStatus !== 'authenticated') return
      setLoading(true); setError(null)
      try {
        const response = await requestsApi.list(projectId, { page, method: method === 'all' ? '' : method, status, route })
        if (active) setResult(response)
      } catch (cause) {
        if (active) setError(cause instanceof ApiError && cause.code === 'network_error' ? 'Could not reach the request log service. Check your connection and try again.' : 'Could not load request logs. Try again.')
      } finally { if (active) setLoading(false) }
    })
    return () => { active = false }
  }, [authStatus, method, page, projectId, reloadTick, route, status])

  const changeMethod = (value: string) => { setMethod(value); setPage(1) }
  const changeStatus = (value: string) => { setStatus(value); setPage(1) }
  const changeRoute = (value: string) => { setRoute(value); setPage(1) }
  const emptyResults = result?.total === 0

  return <>
    <SectionHeader title="Request explorer" description={`Search request logs for ${projectName}. Newest requests appear first.`} />
    <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(200px,1fr)_130px_150px]"><Input value={route} onChange={(event) => changeRoute(event.target.value)} placeholder="Filter route…" aria-label="Filter route" /><Select value={method} onValueChange={changeMethod}><SelectTrigger aria-label="Filter method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All methods</SelectItem>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select><Input type="number" min={100} max={599} value={status} onChange={(event) => changeStatus(event.target.value)} placeholder="Any status" aria-label="Filter status code" /></div>
    {error && <div role="alert" className="mb-3 flex items-center justify-between rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><span>{error}</span><Button size="sm" variant="ghost" onClick={() => setReloadTick((current) => current + 1)}>Retry</Button></div>}
    <Card>{loading && !result ? <LoadingState label="Loading request logs…" /> : error && !result ? <ErrorState title="Request logs unavailable" description={error} /> : emptyResults ? <EmptyState title="No matching requests" description="No request logs match these filters for this project." /> : result ? <DataTable columns={columns} rows={result.requests} rowKey={(row) => row.id} /> : null}</Card>
    {result && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500"><span>{loading ? 'Refreshing… · ' : ''}Showing {result.requests.length ? (result.page - 1) * result.page_size + 1 : 0}–{(result.page - 1) * result.page_size + result.requests.length} of {result.total.toLocaleString()} requests</span><div className="flex items-center gap-2"><Button size="sm" variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</Button><span>Page {result.page}{result.total_pages ? ` of ${result.total_pages}` : ''}</span><Button size="sm" variant="secondary" disabled={page >= result.total_pages || loading} onClick={() => setPage((current) => current + 1)}>Next</Button></div></div>}
  </>
}
