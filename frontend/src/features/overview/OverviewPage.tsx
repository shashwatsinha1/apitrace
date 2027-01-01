import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertCircle, Clock3, Gauge } from 'lucide-react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI, type TimeRange } from '@/app/workspace-ui'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { MetricCard } from '@/components/data/MetricCard'
import { MethodBadge, StatusBadge } from '@/components/data/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ApiError } from '@/lib/api-client'
import { endpointsApi, type EndpointMetrics } from '@/features/endpoints/endpoints-api'
import { requestsApi, type RequestLog } from '@/features/requests/requests-api'
import { getLastDataReceivedView, getLastDataRefreshFailureState, getLastDataRefreshStartState, type LastDataReceivedState } from './last-data-received'
import { SetupPanel } from './SetupPanel'
import { overviewApi, type ProjectOverview } from './overview-api'
import { deploysApi } from './deploys-api'
import { deployMarkerTooltip, deployMarkerVersionLabel, type DeployMarker } from './deploy-markers'
import { whySlowApi, type WhySlowResponse } from './why-slow-api'
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const distributionColors = ['var(--brand)', 'var(--violet)', 'var(--chart-amber)']

function getErrorMessage(cause: unknown, subject: string) {
  return cause instanceof ApiError && cause.code === 'network_error'
    ? `Could not reach ${subject}. Check your connection and try again.`
    : `Could not load ${subject}. Try again.`
}

export function OverviewPage() {
  const { projectId, projects, projectsLoading, timeRange } = useWorkspaceUI()
  const projectName = projects.find((project) => project.id === projectId)?.name
  return <div className="mx-auto w-full max-w-[1080px]">
    {projectId ? <><SetupPanel key={`setup:${projectId}`} projectId={projectId} /><LastDataReceived key={projectId} projectId={projectId} /><ProjectOverviewPage key={projectId} projectId={projectId} projectName={projectName ?? 'Selected project'} range={timeRange} /></> : projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="No project selected" description="Create a project to see its request activity on the overview." /></Card>}
  </div>
}

function ProjectOverviewPage({ projectId, projectName, range }: { projectId: string; projectName: string; range: TimeRange }) {
  const { status } = useAuth()
  const [data, setData] = useState<ProjectOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (status !== 'authenticated') return
      setLoading(true)
      setError(null)
      setData(null)
      try {
        const response = await overviewApi.get(projectId, range)
        if (active) setData(response)
      } catch (cause) {
        if (active) setError(getErrorMessage(cause, 'overview data'))
      } finally {
        if (active) setLoading(false)
      }
    })
    return () => { active = false }
  }, [status, projectId, range, retryCount])

  if (loading && !data) return <LoadingState label="Loading project activity…" />
  if (error && !data) return <Card><ErrorState title="Overview unavailable" description={error} /><div className="-mt-5 pb-4 text-center"><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Try again</Button></div></Card>
  if (!data) return null

  const { summary } = data
  const metrics = [
    { label: 'Total requests', value: summary.total_requests.toLocaleString(), icon: Activity, detail: range.toLowerCase(), badge: 'Total' },
    { label: 'Error rate', value: `${summary.error_rate.toFixed(2)}%`, icon: AlertCircle, detail: `${summary.error_count.toLocaleString()} errors · ${range.toLowerCase()}`, badge: 'Errors' },
    { label: 'Average latency', value: summary.average_latency_ms === null ? '—' : `${summary.average_latency_ms.toFixed(1)} ms`, icon: Clock3, detail: range.toLowerCase(), badge: 'Average' },
    { label: 'Slowest endpoint', value: data.slowest_endpoints[0] ? `${data.slowest_endpoints[0].avg_ms.toFixed(1)} ms` : '—', icon: Gauge, detail: data.slowest_endpoints[0] ? `${data.slowest_endpoints[0].method} ${data.slowest_endpoints[0].route}` : 'No endpoint data yet', badge: 'Slowest' },
  ]

  return <>
    <div className="mb-4 flex items-end justify-between gap-3"><p className="min-w-0 truncate text-xs text-slate-500">Real-time monitoring and insights for <span className="font-medium text-slate-300">{projectName}</span></p><span className="hidden shrink-0 text-[10px] text-slate-500 sm:inline">Selected range: {range.toLowerCase()}</span></div>
    <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{metrics.map((metric) => <MetricCard key={metric.label} {...metric} />)}</div>
    {error && <div className="mb-3 flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="alert"><span>{error} Showing the last loaded data.</span><Button size="sm" variant="ghost" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div>}
    <AnalyticsPanel projectId={projectId} range={range} overview={data} />
  </>
}

function LastDataReceived({ projectId }: { projectId: string }) {
  const { status } = useAuth()
  const [state, setState] = useState<LastDataReceivedState>({ kind: 'loading' })
  const [now, setNow] = useState(() => Date.now())
  const [retryCount, setRetryCount] = useState(0)
  const lastSuccessfulState = useRef<LastDataReceivedState | null>(null)
  const view = getLastDataReceivedView(state, now)

  useEffect(() => {
    let active = true
    const load = async (backgroundRefresh = false) => {
      if (status !== 'authenticated') return
      if (!backgroundRefresh) setState((currentState) => getLastDataRefreshStartState(currentState, backgroundRefresh))
      try {
        const response = await requestsApi.list(projectId, { page: 1, method: '', status: '', route: '' })
        if (active) {
          const latest = response.requests[0]
          const nextState: LastDataReceivedState = latest ? { kind: 'received', at: latest.created_at } : { kind: 'empty' }
          lastSuccessfulState.current = nextState
          setState(nextState)
        }
      } catch (cause) {
        if (active) setState(getLastDataRefreshFailureState(
          lastSuccessfulState.current,
          getErrorMessage(cause, 'latest request time'),
          backgroundRefresh,
        ))
      }
    }

    void load()
    const refreshTimer = window.setInterval(() => { void load(true) }, 60_000)
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      active = false
      window.clearInterval(refreshTimer)
      window.clearInterval(clockTimer)
    }
  }, [status, projectId, retryCount])

  if (view.kind === 'loading') return <div className="mb-5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-slate-500" aria-live="polite">Loading last data received…</div>
  if (view.kind === 'error') return <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-slate-400" role="status"><span>{view.message}</span><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div>
  if (view.kind === 'empty') return <div className="mb-5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-slate-400" role="status">{view.message}</div>
  if (view.kind === 'stale') return <div className="mb-5 rounded-lg border border-amber-300/40 bg-amber-400/10 px-3 py-2.5 text-xs text-amber-200" role="status"><span className="font-semibold">Last data received {view.elapsed}.</span> There has been no request in the last 24 hours. This could mean nobody has used the app, or that ingestion is misconfigured; check <code className="rounded bg-black/10 px-1">APITRACE_API_KEY</code>.</div>
  return <div className="mb-5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-slate-400" role="status">Last data received <span className="font-medium text-slate-200">{view.elapsed}</span>.</div>
}

function AnalyticsPanel({ projectId, range, overview }: { projectId: string; range: TimeRange; overview: ProjectOverview }) {
  const { status } = useAuth()
  const [tab, setTab] = useState<'overview' | 'logs'>('overview')
  const [endpoints, setEndpoints] = useState<EndpointMetrics[]>([])
  const [endpointLoading, setEndpointLoading] = useState(true)
  const [endpointError, setEndpointError] = useState<string | null>(null)
  const [deploys, setDeploys] = useState<DeployMarker[]>([])
  const [deploysError, setDeploysError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (status !== 'authenticated') return
      setEndpointLoading(true)
      setEndpointError(null)
      try {
        const response = await endpointsApi.list(projectId, range)
        if (active) setEndpoints(response.endpoints)
      } catch (cause) {
        if (active) setEndpointError(getErrorMessage(cause, 'endpoint metrics'))
      } finally {
        if (active) setEndpointLoading(false)
      }
    })
    return () => { active = false }
  }, [status, projectId, range, retryCount])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (status !== 'authenticated') return
      setDeploysError(null)
      try {
        const response = await deploysApi.list(projectId, range)
        if (active) setDeploys(response.deploys)
      } catch (cause) {
        if (active) {
          setDeploys([])
          setDeploysError(getErrorMessage(cause, 'deploy markers'))
        }
      }
    })
    return () => { active = false }
  }, [status, projectId, range])

  return <Card className="overflow-hidden">
    <div role="tablist" aria-label="API analytics views" className="flex border-b border-border bg-card px-2 sm:px-4">
      <button id="overview-tab" type="button" role="tab" aria-selected={tab === 'overview'} aria-controls="overview-panel" onClick={() => setTab('overview')} className={`relative px-4 py-3 text-xs font-semibold transition-colors ${tab === 'overview' ? 'text-foreground' : 'text-slate-500 hover:text-slate-300'}`}>Overview{tab === 'overview' && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand" />}</button>
      <button id="logs-tab" type="button" role="tab" aria-selected={tab === 'logs'} aria-controls="logs-panel" onClick={() => setTab('logs')} className={`relative px-4 py-3 text-xs font-semibold transition-colors ${tab === 'logs' ? 'text-foreground' : 'text-slate-500 hover:text-slate-300'}`}>Live Logs{tab === 'logs' && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand" />}</button>
    </div>
    {tab === 'overview' ? <div id="overview-panel" role="tabpanel" aria-labelledby="overview-tab" className="p-4 sm:p-5">
      <RequestVolume hourly={overview.hourly_requests} range={range} deploys={deploys} deploysError={deploysError} />
      <div className="mt-5 grid gap-5 border-t border-border pt-5 lg:grid-cols-2">
        {endpointLoading && endpoints.length === 0 ? <LoadingState label="Loading endpoint metrics…" /> : endpointError && endpoints.length === 0 ? <div><ErrorState title="Endpoint metrics unavailable" description={endpointError} /><div className="-mt-5 pb-3 text-center"><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div></div> : <EndpointDistribution endpoints={endpoints} />}
        {endpointLoading && endpoints.length === 0 ? <LoadingState label="Loading endpoint metrics…" /> : endpointError && endpoints.length === 0 ? null : <RequestsByEndpoint endpoints={endpoints} />}
      </div>
      <div className="mt-5 border-t border-border pt-5">
        <EndpointLatencyBars endpoints={endpoints} loading={endpointLoading} error={endpointError} range={range} onRetry={() => setRetryCount((count) => count + 1)} />
      </div>
      <div className="mt-5 border-t border-border pt-5"><WhySlowPanel projectId={projectId} range={range} /></div>
    </div> : <div id="logs-panel" role="tabpanel" aria-labelledby="logs-tab" className="p-4 sm:p-5"><LiveLogs projectId={projectId} /></div>}
  </Card>
}

function RequestVolume({ hourly, range, deploys, deploysError }: {
  hourly: ProjectOverview['hourly_requests']
  range: TimeRange
  deploys: DeployMarker[]
  deploysError: string | null
}) {
  const bucketLabels: Record<TimeRange, string> = {
    'Last hour': '5-minute buckets · last hour',
    '24 hours': 'Hourly buckets · last 24 hours',
    '7 days': '6-hour buckets · last 7 days',
    '30 days': 'Daily buckets · last 30 days',
  }
  const chartData = useMemo(() => hourly.map((item) => ({
    timestamp: new Date(item.hour).getTime(),
    requests: item.total,
    errors: item.errors,
  })), [hourly])
  const peak = Math.max(0, ...hourly.map((item) => item.total))
  const bucketDurationMs: Record<TimeRange, number> = {
    'Last hour': 5 * 60 * 1000,
    '24 hours': 60 * 60 * 1000,
    '7 days': 6 * 60 * 60 * 1000,
    '30 days': 24 * 60 * 60 * 1000,
  }
  const chartStart = chartData[0]?.timestamp ?? 0
  const chartEnd = Math.max(
    (chartData.at(-1)?.timestamp ?? chartStart) + bucketDurationMs[range],
    ...deploys.map((marker) => new Date(marker.deployed_at).getTime()),
  )

  return <section aria-label="Request volume">
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-sm font-semibold tracking-tight">Request Volume</h2><p className="mt-1 text-[11px] text-slate-500">Requests and errors · {bucketLabels[range]}</p>{deploysError && <p className="mt-1 text-[10px] text-danger">{deploysError}</p>}</div>
      <div className="flex items-center gap-4 text-[10px] text-slate-400"><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-brand" />Requests</span><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-danger" />Errors</span></div>
    </div>
    {hourly.length === 0 ? <EmptyState title="No request volume yet" description="The chart will fill in as this project receives requests." /> : <div className="h-[270px] w-full sm:h-[310px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 10, right: 96, bottom: 15, left: 0 }}>
          <defs><linearGradient id="request-volume-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--brand)" stopOpacity={0.28} /><stop offset="95%" stopColor="var(--brand)" stopOpacity={0.015} /></linearGradient></defs>
          <CartesianGrid stroke="var(--grid-line)" strokeDasharray="3 5" vertical={false} />
          <XAxis type="number" scale="time" dataKey="timestamp" domain={[chartStart, chartEnd]} tickFormatter={(timestamp: number) => formatBucketLabel(new Date(timestamp).toISOString(), range)} tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'var(--border)' }} minTickGap={25} label={{ value: 'Time', position: 'insideBottom', offset: -8, fill: 'var(--text-muted)', fontSize: 10 }} />
          <YAxis allowDecimals={false} domain={[0, Math.max(1, peak)]} tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickLine={false} axisLine={false} width={38} label={{ value: 'Requests', angle: -90, position: 'insideLeft', fill: 'var(--text-muted)', fontSize: 10 }} />
          <Tooltip content={<VolumeTooltip />} cursor={{ stroke: 'var(--border)', strokeDasharray: '3 4' }} />
          <Area type="monotone" dataKey="requests" name="Requests" stroke="var(--brand)" strokeWidth={2.5} fill="url(#request-volume-fill)" dot={{ r: 2.7, fill: 'var(--brand)', strokeWidth: 0 }} activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }} />
          <Line type="monotone" dataKey="errors" name="Errors" stroke="var(--danger)" strokeWidth={2.2} dot={{ r: 2.5, fill: 'var(--danger)', strokeWidth: 0 }} activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }} />
          {deploys.map((marker) => <ReferenceLine key={marker.id} x={new Date(marker.deployed_at).getTime()} stroke="var(--chart-amber)" strokeDasharray="4 4" label={(props) => {
            const viewBox = props.viewBox as { x?: number; y?: number } | undefined
            if (viewBox?.x === undefined) return null
            return <g><title>{deployMarkerTooltip(marker)}</title><text x={viewBox.x + 4} y={(viewBox.y ?? 10) + 12} fill="var(--chart-amber)" fontSize={9}>{deployMarkerVersionLabel(marker.version)}</text></g>
          }} />)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>}
  </section>
}

function formatBucketLabel(value: string, range: TimeRange) {
  const date = new Date(value)
  if (range === 'Last hour') return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (range === '24 hours') return date.toLocaleTimeString([], { hour: 'numeric' })
  if (range === '7 days') return date.toLocaleDateString([], { weekday: 'short', hour: 'numeric' })
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function VolumeTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string | number }) {
  if (!active || !payload?.length) return null
  const labelText = typeof label === 'number' ? new Date(label).toLocaleString() : label
  return <div className="min-w-32 rounded-md border border-border bg-card px-3 py-2 shadow-xl">
    <p className="mb-1.5 text-[10px] font-medium text-slate-400">{labelText}</p>
    {payload.map((item) => <p key={item.name} className="flex items-center justify-between gap-4 text-[10px]"><span className="flex items-center gap-1.5 text-slate-300"><i className="size-1.5 rounded-full" style={{ backgroundColor: item.color }} />{item.name}</span><strong className="tabular-nums text-foreground">{item.value}</strong></p>)}
  </div>
}

type DistributionItem = { name: string; method: string; route: string; request_count: number; color: string }

function endpointDistribution(endpoints: EndpointMetrics[]): DistributionItem[] {
  const sorted = endpoints.slice().sort((a, b) => b.request_count - a.request_count)
  const top = sorted.slice(0, 5).map((endpoint, index) => ({
    name: `${endpoint.method} ${endpoint.route}`,
    method: endpoint.method,
    route: endpoint.route,
    request_count: endpoint.request_count,
    color: distributionColors[index % distributionColors.length],
  }))
  const otherCount = sorted.slice(5).reduce((total, endpoint) => total + endpoint.request_count, 0)
  if (otherCount > 0) top.push({ name: 'Other endpoints', method: '', route: 'Other endpoints', request_count: otherCount, color: 'var(--muted-foreground)' })
  return top
}

function EndpointDistribution({ endpoints }: { endpoints: EndpointMetrics[] }) {
  const data = endpointDistribution(endpoints)
  if (data.length === 0) return <section><h2 className="mb-3 text-sm font-semibold">Endpoint Distribution</h2><EmptyState title="No endpoint data yet" description="Request distribution appears once this project receives traffic." /></section>
  const total = data.reduce((sum, item) => sum + item.request_count, 0)
  return <section>
    <div className="mb-3"><h2 className="text-sm font-semibold">Endpoint Distribution</h2><p className="mt-1 text-[11px] text-slate-500">Share of requests · {total.toLocaleString()} total</p></div>
    <div className="relative mx-auto h-[250px] max-w-[420px]">
      <ResponsiveContainer width="100%" height="100%"><PieChart><Tooltip content={<DistributionTooltip />} /><Pie data={data} dataKey="request_count" nameKey="name" cx="50%" cy="50%" innerRadius="54%" outerRadius="76%" paddingAngle={2} stroke="var(--card)" strokeWidth={3} labelLine={false} label={({ percent }) => `${Math.round((percent ?? 0) * 100)}%`}>{data.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie></PieChart></ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="mt-1 text-center"><div className="text-2xl font-semibold tracking-tight">{total.toLocaleString()}</div><div className="text-[10px] text-slate-500">requests</div></div></div>
    </div>
  </section>
}

function DistributionTooltip({ active, payload }: { active?: boolean; payload?: Array<{ name: string; value: number; payload: { color: string } }> }) {
  const item = payload?.[0]
  if (!active || !item) return null
  return <div className="rounded-md border border-border bg-card px-3 py-2 shadow-xl"><p className="text-[10px] text-slate-300">{item.name}</p><p className="mt-1 text-[10px] font-semibold text-foreground">{item.value.toLocaleString()} requests</p></div>
}

function RequestsByEndpoint({ endpoints }: { endpoints: EndpointMetrics[] }) {
  const rows = endpointDistribution(endpoints)
  const total = rows.reduce((sum, row) => sum + row.request_count, 0)
  return <section>
    <div className="mb-3"><h2 className="text-sm font-semibold">Requests by Endpoint</h2><p className="mt-1 text-[11px] text-slate-500">Ranked by request count · {total.toLocaleString()} total</p></div>
    {rows.length === 0 ? <EmptyState title="No endpoint requests" description="Ranked endpoints appear when requests are recorded." /> : <ol className="space-y-2">
      {rows.map((row, index) => <li key={row.name} className="flex items-center gap-3 rounded-md border border-border bg-muted/55 px-3 py-2.5">
        <span className="w-4 text-right text-[10px] tabular-nums text-slate-500">{index + 1}</span><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: row.color }} /><div className="min-w-0 flex-1"><div className="truncate font-mono text-[10px] text-slate-300">{row.name}</div><div className="mt-0.5 text-[9px] text-slate-500">{total ? `${((row.request_count / total) * 100).toFixed(1)}% of requests` : '0% of requests'}</div></div><strong className="shrink-0 text-xs tabular-nums text-foreground">{row.request_count.toLocaleString()}</strong>
      </li>)}
    </ol>}
  </section>
}

function EndpointLatencyBars({ endpoints, loading, error, range, onRetry }: { endpoints: EndpointMetrics[]; loading: boolean; error: string | null; range: TimeRange; onRetry: () => void }) {
  const rows = endpoints.slice().sort((a, b) => b.p95_ms - a.p95_ms).slice(0, 6)
  const maxLatency = Math.max(1, ...rows.map((item) => item.p95_ms))
  return <section>
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-sm font-semibold">Endpoint Latency</h2><p className="mt-1 text-[11px] text-slate-500">P50 and P95 · {range.toLowerCase()}</p></div><div className="flex gap-3 text-[10px] text-slate-400"><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-brand" />P50</span><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-violet" />P95</span></div></div>
    {loading && rows.length === 0 ? <LoadingState label="Loading endpoint latency…" /> : error && rows.length === 0 ? <div><ErrorState title="Latency unavailable" description={error} /><div className="-mt-5 pb-3 text-center"><Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button></div></div> : rows.length === 0 ? <EmptyState title="No endpoint latency yet" description="Latency bars will appear when this project receives requests." /> : <div className="grid gap-3 sm:grid-cols-2">{rows.map((endpoint) => <div key={`${endpoint.method}:${endpoint.route}`} className="rounded-md border border-border bg-muted/45 p-3"><div className="mb-2 flex items-center gap-2"><MethodBadge method={endpoint.method} /><span className="min-w-0 truncate font-mono text-[10px] text-slate-300">{endpoint.route}</span></div><div className="space-y-2"><LatencyBar label="P50" value={endpoint.p50_ms} max={maxLatency} tone="brand" /><LatencyBar label="P95" value={endpoint.p95_ms} max={maxLatency} tone="violet" /></div></div>)}</div>}
  </section>
}

function LatencyBar({ label, value, max, tone }: { label: string; value: number; max: number; tone: 'brand' | 'violet' }) {
  const width = value === 0 ? 0 : Math.max(2, (value / max) * 100)
  return <div className="grid grid-cols-[28px_minmax(0,1fr)_58px] items-center gap-2 text-[9px]"><span className="text-slate-500">{label}</span><div className="h-1.5 overflow-hidden rounded-full bg-background"><div className={`h-full rounded-full ${tone === 'brand' ? 'bg-brand' : 'bg-violet'}`} style={{ width: `${width}%` }} /></div><span className="text-right tabular-nums text-slate-400">{value.toFixed(1)} ms</span></div>
}

function LiveLogs({ projectId }: { projectId: string }) {
  const { status } = useAuth()
  const [requests, setRequests] = useState<RequestLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (status !== 'authenticated') return
      setLoading(true)
      setError(null)
      try {
        const response = await requestsApi.list(projectId, { page: 1, method: '', status: '', route: '' })
        if (active) setRequests(response.requests)
      } catch (cause) {
        if (active) setError(getErrorMessage(cause, 'request logs'))
      } finally {
        if (active) setLoading(false)
      }
    })
    return () => { active = false }
  }, [status, projectId, retryCount])

  return <section><div className="mb-4 flex items-end justify-between gap-3"><div><h2 className="text-sm font-semibold">Live Logs</h2><p className="mt-1 text-[11px] text-slate-500">Latest requests received by this project</p></div><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Refresh</Button></div>
    {loading && requests.length === 0 ? <LoadingState label="Loading recent requests…" /> : error && requests.length === 0 ? <div><ErrorState title="Request logs unavailable" description={error} /><div className="-mt-5 pb-3 text-center"><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div></div> : requests.length === 0 ? <EmptyState title="No requests yet" description="Recent requests will appear here when the project receives traffic." /> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-[10px]"><thead><tr className="border-b border-border text-[9px] uppercase tracking-[0.08em] text-slate-500"><th className="px-2 py-2 font-medium">Time</th><th className="px-2 py-2 font-medium">Method</th><th className="px-2 py-2 font-medium">Endpoint</th><th className="px-2 py-2 font-medium">Status</th><th className="px-2 py-2 text-right font-medium">Latency</th></tr></thead><tbody>{requests.slice(0, 12).map((request) => <tr key={request.id} className="border-b border-border/70 last:border-0"><td className="whitespace-nowrap px-2 py-2.5 text-slate-500">{new Date(request.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td><td className="px-2 py-2.5"><MethodBadge method={request.method} /></td><td className="max-w-[280px] truncate px-2 py-2.5 font-mono text-slate-300">{request.route}</td><td className="px-2 py-2.5"><StatusBadge status={request.status_code >= 500 ? 'critical' : request.status_code >= 400 ? 'warning' : 'healthy'} label={String(request.status_code)} /></td><td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-slate-300">{request.response_time_ms.toFixed(1)} ms</td></tr>)}</tbody></table></div>}
  </section>
}

function WhySlowPanel({ projectId, range }: { projectId: string; range: TimeRange }) {
  const { status } = useAuth()
  const [data, setData] = useState<WhySlowResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true
    void Promise.resolve().then(async () => {
      if (status !== 'authenticated') return
      setLoading(true)
      setError(null)
      setData(null)
      try {
        const response = await whySlowApi.get(projectId, range)
        if (active) setData(response)
      } catch (cause) {
        if (active) setError(getErrorMessage(cause, 'endpoint comparison'))
      } finally {
        if (active) setLoading(false)
      }
    })
    return () => { active = false }
  }, [status, projectId, range, retryCount])

  return <Card className="p-4 sm:p-5">
    <div className="mb-4"><h2 className="text-sm font-semibold">Why is it slow?</h2><p className="mt-1 text-[11px] leading-5 text-slate-500">Observed changes in p95 latency and error rate for {range.toLowerCase()}, compared with the previous window of the same length.</p></div>
    {loading && !data ? <LoadingState label="Comparing endpoint windows…" /> : error && !data ? <div><ErrorState title="Endpoint comparison unavailable" description={error} /><div className="-mt-5 pb-3 text-center"><Button size="sm" variant="secondary" onClick={() => setRetryCount((count) => count + 1)}>Retry</Button></div></div> : !data ? null : data.eligible_endpoint_count === 0 ? <div className="rounded-md border border-border bg-muted/45 px-4 py-4"><h3 className="text-xs font-semibold text-foreground">Not enough data yet</h3><p className="mt-1 text-[11px] leading-5 text-slate-500">An endpoint needs at least 10 requests in both the selected range and the previous range before it can be compared.</p></div> : data.slower_endpoints.length === 0 ? <div className="rounded-md border border-border bg-muted/45 px-4 py-4"><h3 className="text-xs font-semibold text-foreground">Nothing got slower</h3><p className="mt-1 text-[11px] leading-5 text-slate-500">No endpoint had a p95 increase of at least 30% and 100 ms in this comparison.</p></div> : <div className="space-y-3">{data.slower_endpoints.map((endpoint) => <article key={`${endpoint.method}:${endpoint.route}`} className="rounded-md border border-border bg-muted/45 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2"><MethodBadge method={endpoint.method} /><span className="min-w-0 truncate font-mono text-[11px] text-slate-200">{endpoint.route}</span></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div><p className="text-[9px] font-medium uppercase tracking-wide text-slate-500">P95 latency</p><p className="mt-1 text-xs font-semibold tabular-nums text-foreground">{endpoint.p95_before_ms.toFixed(1)} ms <span className="text-slate-500">→</span> {endpoint.p95_now_ms.toFixed(1)} ms</p><p className="mt-0.5 text-[10px] text-warning">+{endpoint.p95_change_percent.toFixed(1)}%</p></div>
        <div><p className="text-[9px] font-medium uppercase tracking-wide text-slate-500">Rise seen from (approx.)</p><p className="mt-1 text-[11px] text-slate-300">{endpoint.rise_started_at ? new Date(endpoint.rise_started_at).toLocaleString() : 'No time bucket crossed the threshold'}</p>{endpoint.rise_after_deploy_version && <p className="mt-1 text-[10px] text-chart-amber">Rise started after deploy {endpoint.rise_after_deploy_version}</p>}</div>
        <div><p className="text-[9px] font-medium uppercase tracking-wide text-slate-500">Error rate</p><p className="mt-1 text-[11px] text-slate-300">{endpoint.errors_also_rose ? 'Also rose' : 'Did not rise'}</p><p className="mt-0.5 text-[10px] tabular-nums text-slate-500">{endpoint.error_rate_before.toFixed(2)}% → {endpoint.error_rate_now.toFixed(2)}%</p></div>
      </div>
      <p className="mt-3 border-t border-border/70 pt-2 text-[9px] text-slate-500">{endpoint.request_count_before.toLocaleString()} requests before · {endpoint.request_count_now.toLocaleString()} requests now</p>
    </article>)}</div>}
  </Card>
}
