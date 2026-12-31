import { useCallback, useEffect, useState } from 'react'
import { BellRing, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { SectionHeader } from '@/components/data/SectionHeader'
import { StatusBadge } from '@/components/data/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/lib/api-client'
import { alertsApi, type AlertEndpoint, type AlertEvent, type AlertMetric, type AlertRule } from './alerts-api'

function ruleText(metric: AlertMetric, threshold: number, windowMinutes: number, minimum: number) {
  const condition = metric === 'error_rate' ? `error rate above ${threshold}%` : `p95 latency above ${threshold} ms`
  return `${condition} over ${windowMinutes} minute${windowMinutes === 1 ? '' : 's'} (minimum ${minimum} requests)`
}

function alertError(error: unknown) {
  if (error instanceof ApiError && error.code === 'network_error') return 'Could not reach the alerts service. Check your connection and try again.'
  if (error instanceof ApiError && error.code === 'invalid_alert_rule') return 'Enter a valid threshold, a window from 1 to 10,080 minutes, and a positive minimum request count.'
  if (error instanceof ApiError && error.code === 'invalid_alert_endpoint') return 'Choose an endpoint logged by this project and enter a valid method and route.'
  return 'The alert request failed. Try again.'
}

export function AlertsPage() {
  const { projectId, projects, projectsLoading } = useWorkspaceUI()
  if (!projectId) return <><SectionHeader title="Alerts" description="Manage in-app alert rules for the selected project." />{projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="No project selected" description="Create or select a project to manage its alerts." /></Card>}</>
  return <ProjectAlerts key={projectId} projectId={projectId} projectName={projects.find((project) => project.id === projectId)?.name ?? 'Selected project'} />
}

function ProjectAlerts({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { status } = useAuth()
  const [rules, setRules] = useState<AlertRule[]>([])
  const [events, setEvents] = useState<AlertEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [metric, setMetric] = useState<AlertMetric>('error_rate')
  const [threshold, setThreshold] = useState('5')
  const [windowMinutes, setWindowMinutes] = useState('5')
  const [minimumRequests, setMinimumRequests] = useState('20')
  const [targetScope, setTargetScope] = useState<'project' | 'endpoint'>('project')
  const [endpoints, setEndpoints] = useState<AlertEndpoint[]>([])
  const [endpointsLoading, setEndpointsLoading] = useState(false)
  const [selectedEndpoint, setSelectedEndpoint] = useState('')
  const [saving, setSaving] = useState(false)
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (status !== 'authenticated') return
    setLoading(true); setLoadError(null)
    try {
      const response = await alertsApi.list(projectId)
      setRules(response.rules); setEvents(response.events)
    } catch (error) { setLoadError(alertError(error)) }
    finally { setLoading(false) }
  }, [status, projectId])

  useEffect(() => { void Promise.resolve().then(reload) }, [reload])

  const createRule = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (status !== 'authenticated' || saving) return
    const selected = endpoints.find((endpoint) => `${endpoint.method} ${endpoint.route}` === selectedEndpoint)
    const input = {
      metric,
      threshold: Number(threshold),
      window_minutes: Number(windowMinutes),
      minimum_request_count: Number(minimumRequests),
      endpoint_method: targetScope === 'endpoint' ? selected?.method ?? null : null,
      endpoint_route: targetScope === 'endpoint' ? selected?.route ?? null : null,
    }
    setSaving(true); setActionError(null)
    try {
      await alertsApi.create(projectId, input)
      setDialogOpen(false)
      await reload()
    } catch (error) { setActionError(alertError(error)) }
    finally { setSaving(false) }
  }

  const openCreateDialog = async () => {
    setActionError(null); setTargetScope('project'); setSelectedEndpoint(''); setDialogOpen(true); setEndpointsLoading(true)
    try { setEndpoints((await alertsApi.endpoints(projectId)).endpoints) }
    catch { setActionError('Could not load this project’s logged endpoints.') }
    finally { setEndpointsLoading(false) }
  }

  const toggleRule = async (rule: AlertRule) => {
    if (status !== 'authenticated' || savingRuleId) return
    setSavingRuleId(rule.id); setActionError(null)
    try { await alertsApi.setEnabled(projectId, rule.id, !rule.enabled); await reload() }
    catch (error) { setActionError(alertError(error)) }
    finally { setSavingRuleId(null) }
  }

  const deleteRule = async (rule: AlertRule) => {
    if (status !== 'authenticated' || savingRuleId || !window.confirm(`Delete this rule: ${ruleText(rule.metric, rule.threshold, rule.window_minutes, rule.minimum_request_count)}?`)) return
    setSavingRuleId(rule.id); setActionError(null)
    try { await alertsApi.remove(projectId, rule.id); await reload() }
    catch (error) { setActionError(alertError(error)) }
    finally { setSavingRuleId(null) }
  }

  return <>
    <SectionHeader title="Alerts" description={`In-app alert rules and history for ${projectName}. Checks run once per minute.`} action={<Button onClick={() => void openCreateDialog()}><Plus className="size-3.5" />Create rule</Button>} />
    {actionError && <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{actionError}</p>}
    {loadError && <div role="alert" className="mb-3 flex items-center justify-between rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><span>{loadError}</span><Button size="sm" variant="ghost" onClick={() => void reload()}>Retry</Button></div>}
    <SectionHeader title="Rules" description="A rule fires when its threshold is crossed and the minimum request count is met." />
    <Card className="mb-5">{loading && rules.length === 0 ? <LoadingState label="Loading alert rules…" /> : loadError && rules.length === 0 ? <ErrorState title="Alert rules unavailable" description={loadError} /> : rules.length === 0 ? <EmptyState title="No alert rules yet" description="Create a rule to monitor this project's error rate or p95 latency." action={<Button onClick={() => void openCreateDialog()}>Create rule</Button>} /> : <div className="divide-y divide-slate-100">{rules.map((rule) => <div key={rule.id} className="flex flex-wrap items-center gap-3 p-4"><span className={`grid size-8 shrink-0 place-items-center rounded-md ${rule.enabled ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'}`}><BellRing className="size-4" /></span><div className="min-w-[220px] flex-1"><div className="flex items-center gap-2"><h3 className="text-[11px] font-semibold">{rule.metric === 'error_rate' ? 'Error rate' : 'P95 latency'}</h3><StatusBadge status={rule.enabled ? 'active' : 'revoked'} label={rule.enabled ? 'Enabled' : 'Disabled'} /></div><p className="mt-1 text-[10px] text-slate-500">{ruleText(rule.metric, rule.threshold, rule.window_minutes, rule.minimum_request_count)}</p><p className="mt-1 font-mono text-[10px] text-slate-500">{rule.endpoint_method ? `${rule.endpoint_method} ${rule.endpoint_route}` : 'Whole project'}</p></div><Button size="sm" variant="secondary" disabled={savingRuleId !== null} onClick={() => void toggleRule(rule)}>{savingRuleId === rule.id ? 'Saving…' : rule.enabled ? 'Disable' : 'Enable'}</Button><Button size="icon-sm" variant="ghost" aria-label="Delete alert rule" title="Delete rule" disabled={savingRuleId !== null} onClick={() => void deleteRule(rule)}><Trash2 className="size-3.5" /></Button></div>)}</div>}</Card>
    <SectionHeader title="Alert history" description="The 100 most recent alert events for this project." />
    <Card>{loading && events.length === 0 ? <LoadingState label="Loading alert history…" /> : loadError && events.length === 0 ? <ErrorState title="Alert history unavailable" description={loadError} /> : events.length === 0 ? <EmptyState title="No alert events" description="Triggered and resolved alerts will appear here." /> : <div className="divide-y divide-slate-100">{events.map((item) => <EventRow key={item.id} event={item} />)}</div>}</Card>
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent><DialogTitle>Create alert rule</DialogTitle><DialogDescription>Rules use matching requests from a rolling window. Whole project is the default.</DialogDescription><form className="mt-4 space-y-3" onSubmit={(event) => void createRule(event)}><label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Scope</span><Select value={targetScope} onValueChange={(value) => setTargetScope(value as 'project' | 'endpoint')}><SelectTrigger aria-label="Alert scope"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="project">Whole project</SelectItem><SelectItem value="endpoint">One endpoint</SelectItem></SelectContent></Select></label>{targetScope === 'endpoint' && <label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Logged endpoint</span><Select value={selectedEndpoint} onValueChange={setSelectedEndpoint}><SelectTrigger aria-label="Logged endpoint" disabled={endpointsLoading || endpoints.length === 0}><SelectValue placeholder={endpointsLoading ? 'Loading endpoints…' : endpoints.length ? 'Choose method and route' : 'No logged endpoints'} /></SelectTrigger><SelectContent>{endpoints.map((endpoint) => <SelectItem key={`${endpoint.method} ${endpoint.route}`} value={`${endpoint.method} ${endpoint.route}`}>{endpoint.method} {endpoint.route}</SelectItem>)}</SelectContent></Select></label>}<label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Metric</span><Select value={metric} onValueChange={(value) => { const next = value as AlertMetric; setMetric(next); setThreshold(next === 'error_rate' ? '5' : '500') }}><SelectTrigger aria-label="Alert metric"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="error_rate">Error rate</SelectItem><SelectItem value="p95_latency">P95 latency</SelectItem></SelectContent></Select></label><label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Threshold {metric === 'error_rate' ? '(%)' : '(ms)'}</span><Input type="number" min="0" max={metric === 'error_rate' ? 100 : undefined} step="any" required value={threshold} onChange={(event) => setThreshold(event.target.value)} /></label><label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Window (minutes, 1–10,080)</span><Input type="number" min="1" max="10080" step="1" required value={windowMinutes} onChange={(event) => setWindowMinutes(event.target.value)} /></label><label className="block space-y-1 text-[10px] font-medium text-slate-600"><span>Minimum requests</span><Input type="number" min="1" step="1" required value={minimumRequests} onChange={(event) => setMinimumRequests(event.target.value)} /></label>{actionError && <p role="alert" className="text-xs text-red-700">{actionError}</p>}<div className="flex justify-end gap-2"><Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || (targetScope === 'endpoint' && (!selectedEndpoint || endpointsLoading))}>{saving ? 'Creating…' : 'Create rule'}</Button></div></form></DialogContent></Dialog>
  </>
}

function EventRow({ event }: { event: AlertEvent }) {
  const unit = event.metric === 'error_rate' ? '%' : ' ms'
  const title = event.metric === 'error_rate' ? 'Error rate' : 'P95 latency'
  return <div className="flex flex-wrap items-center gap-3 p-4"><span className={`grid size-8 shrink-0 place-items-center rounded-md ${event.resolved_at ? 'bg-slate-100 text-slate-500' : 'bg-rose-50 text-rose-700'}`}><BellRing className="size-4" /></span><div className="min-w-[220px] flex-1"><div className="flex items-center gap-2"><h3 className="text-[11px] font-semibold">{title} {event.observed_value.toFixed(2)}{unit}</h3><StatusBadge status={event.resolved_at ? 'resolved' : 'open'} label={event.resolved_at ? 'Resolved' : 'Open'} /></div><p className="mt-1 font-mono text-[10px] text-slate-500">{event.endpoint_method ? `${event.endpoint_method} ${event.endpoint_route}` : 'Whole project'}</p><p className="mt-1 text-[10px] text-slate-500">Threshold {event.threshold}{unit} · {event.request_count} requests · {event.window_minutes} minute window</p></div><div className="text-right text-[9px] text-slate-500"><div>{new Date(event.triggered_at).toLocaleString()}</div>{event.resolved_at && <div className="mt-1">{event.resolved_reason === 'recovered' ? 'Recovered' : event.resolved_reason === 'disabled' ? 'Rule disabled' : 'Rule deleted'} · {new Date(event.resolved_at).toLocaleString()}</div>}</div></div>
}
