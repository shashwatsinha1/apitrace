import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertCircle, ArrowRight, Clock3, Gauge } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { MetricCard } from '@/components/data/MetricCard'
import { MethodBadge } from '@/components/data/StatusBadge'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { ApiError } from '@/lib/api-client'
import { overviewApi, type ProjectOverview } from './overview-api'

function endpointColumns(): DataColumn<ProjectOverview['slowest_endpoints'][number]>[] {
  return [
    { key: 'endpoint', header: 'Endpoint', cell: (row) => <div className="flex items-center gap-2"><MethodBadge method={row.method} /><span className="font-mono text-[10px] text-slate-700">{row.route}</span></div> },
    { key: 'requests', header: 'Requests', className: 'text-right', cell: (row) => <span className="tabular-nums">{row.total.toLocaleString()}</span> },
    { key: 'errors', header: 'Errors', className: 'text-right', cell: (row) => <span className="tabular-nums">{row.errors.toLocaleString()}</span> },
    { key: 'latency', header: 'Avg latency', className: 'text-right', cell: (row) => <span className="font-medium tabular-nums text-slate-700">{row.avg_ms.toFixed(1)} ms</span> },
  ]
}

function RequestVolume({ hourly }: { hourly: ProjectOverview['hourly_requests'] }) {
  const peak = Math.max(0, ...hourly.map((item) => item.total))
  return <Card className="h-full overflow-hidden"><CardHeader><div><h3 className="text-[12px] font-semibold tracking-tight">Request volume</h3><p className="mt-1 text-[10px] text-slate-500">Requests per hour · last 24 hours</p></div><span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-semibold text-emerald-700">Live data</span></CardHeader><CardContent><div className="relative h-[180px] rounded-md bg-slate-50/70 px-2 pb-6 pt-3"><div className="absolute inset-x-2 top-3 bottom-6 flex flex-col justify-between">{[1, 2, 3, 4].map((line) => <div key={line} className="border-t border-dashed border-slate-200" />)}</div><div className="relative flex h-full items-end gap-1">{hourly.map((item) => <div key={item.hour} className="group relative flex h-full min-w-0 flex-1 items-end" title={`${new Date(item.hour).toLocaleTimeString([], { hour: 'numeric' })}: ${item.total} requests`}><div className="w-full rounded-t-sm bg-blue-500/80 transition-colors group-hover:bg-blue-600" style={{ height: `${peak === 0 ? 0 : Math.max(2, (item.total / peak) * 100)}%` }} /></div>)}</div><div className="absolute inset-x-2 bottom-1 flex justify-between text-[8px] text-slate-400"><span>{hourly[0] ? new Date(hourly[0].hour).toLocaleTimeString([], { hour: 'numeric' }) : '24h ago'}</span><span>12 hours ago</span><span>Now</span></div></div><div className="mt-3 flex items-center justify-between text-[9px] text-slate-500"><span>Peak hour <b className="font-semibold text-slate-700">{peak.toLocaleString()} requests</b></span><span>Total <b className="font-semibold text-slate-700">{hourly.reduce((total, item) => total + item.total, 0).toLocaleString()}</b></span></div></CardContent></Card>
}

export function OverviewPage() {
  const { user } = useAuth()
  const { projectId, projects, projectsLoading } = useWorkspaceUI()
  const navigate = useNavigate()
  const projectName = projects.find((project) => project.id === projectId)?.name
  return <>
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-[19px] font-semibold tracking-[-0.035em]">Good morning, {user?.name.split(' ')[0]}</h2><p className="mt-1 text-[11px] text-slate-500">{projectName ? `Real request data for ${projectName}. Totals and latency cover all recorded requests.` : 'Real request data for the selected project.'}</p></div><Button variant="secondary" size="sm" onClick={() => navigate('/requests')}>View request log <ArrowRight className="size-3.5" /></Button></div>
    {!projectId ? projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="No project selected" description="Create a project to see its request activity on the overview." /></Card> : <OverviewData key={projectId} projectId={projectId} navigateToRequests={() => navigate('/requests')} navigateToEndpoints={() => navigate('/endpoints')} />}
  </>
}

function OverviewData({ projectId, navigateToRequests, navigateToEndpoints }: { projectId: string; navigateToRequests: () => void; navigateToEndpoints: () => void }) {
  const { accessToken } = useAuth()
  const [data, setData] = useState<ProjectOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    if (!accessToken) return
    setLoading(true); setError(null)
    try { setData(await overviewApi.get(accessToken, projectId)) }
    catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'network_error' ? 'Could not reach the overview service. Check your connection and try again.' : 'Could not load overview data. Try again.')
    } finally { setLoading(false) }
  }, [accessToken, projectId])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  if (loading && !data) return <LoadingState label="Loading project activity…" />
  if (error && !data) return <Card><ErrorState title="Overview unavailable" description={error} /><div className="-mt-5 pb-4 text-center"><Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button></div></Card>
  if (!data) return null

  const { summary } = data
  const metrics = [
    { label: 'Total requests', value: summary.total_requests.toLocaleString(), icon: Activity, detail: 'All recorded requests' },
    { label: 'Error rate', value: `${summary.error_rate.toFixed(2)}%`, icon: AlertCircle, detail: `${summary.error_count.toLocaleString()} errors` },
    { label: 'Average latency', value: summary.average_latency_ms === null ? '—' : `${summary.average_latency_ms.toFixed(1)} ms`, icon: Clock3, detail: 'All recorded requests' },
    { label: 'Slowest endpoint', value: data.slowest_endpoints[0] ? `${data.slowest_endpoints[0].avg_ms.toFixed(1)} ms` : '—', icon: Gauge, detail: data.slowest_endpoints[0] ? `${data.slowest_endpoints[0].method} ${data.slowest_endpoints[0].route}` : 'No endpoint data yet' },
  ]
  return <>
    {error && <div className="mb-4 flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="alert"><span>{error} Showing the last loaded data.</span><Button size="sm" variant="ghost" onClick={() => void load()}>Retry</Button></div>}
    <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{metrics.map((metric) => <MetricCard key={metric.label} {...metric} />)}</div>
    <div className="mb-5"><RequestVolume hourly={data.hourly_requests} /></div>
    <SectionHeader title="Slowest endpoints" description="Ranked by average response time across all recorded requests." action={<Button size="sm" variant="ghost" onClick={navigateToEndpoints}>All endpoints <ArrowRight className="size-3.5" /></Button>} />
    <Card>{data.slowest_endpoints.length === 0 ? <EmptyState title="No endpoint data yet" description="Endpoint latency will appear here after this project receives requests." action={<Button size="sm" variant="secondary" onClick={navigateToRequests}>View request log</Button>} /> : <DataTable columns={endpointColumns()} rows={data.slowest_endpoints} rowKey={(row) => `${row.method}:${row.route}`} />}</Card>
  </>
}
