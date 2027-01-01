import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { SectionHeader } from '@/components/data/SectionHeader'
import { EmptyState, LoadingState } from '@/components/data/States'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api-client'
import { uptimeApi, type Monitor } from './uptime-api'

const messages: Record<string, string> = {
  invalid_monitor: 'Enter a public http or https URL without a custom port.',
  monitor_limit_reached: 'This project already has 5 monitors.',
}
const message = (error: unknown) => (error instanceof ApiError && messages[error.code]) || 'The uptime request failed. Try again.'
const percent = (value?: number | null) => (value == null ? '—' : `${value.toFixed(2)}%`)
const colors = { up: 'text-emerald-600', down: 'text-red-600', unknown: 'text-slate-500' }

export function UptimePage() {
  const { projectId, projectsLoading } = useWorkspaceUI()
  if (projectId) return <ProjectUptime key={projectId} projectId={projectId} />
  return <><SectionHeader title="Uptime" description="Check that your app is reachable." />{projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="Select a project first" description="Create or select a project before adding monitors." /></Card>}</>
}

function ProjectUptime({ projectId }: { projectId: string }) {
  const [monitors, setMonitors] = useState<Monitor[] | null>(null)
  const [url, setUrl] = useState('')
  const [interval, setIntervalSeconds] = useState(300)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try { setMonitors((await uptimeApi.list(projectId)).monitors) }
    catch (cause) { setError(message(cause)) }
  }, [projectId])

  useEffect(() => {
    void Promise.resolve().then(reload)
    const timer = window.setInterval(() => void reload(), 30_000)
    return () => window.clearInterval(timer)
  }, [reload])

  const run = async (action: () => Promise<unknown>) => {
    setSaving(true); setError(null)
    try { await action(); await reload() }
    catch (cause) { setError(message(cause)) }
    finally { setSaving(false) }
  }

  return <>
    <SectionHeader title="Uptime" description="A monitor is marked down after two failed checks in a row." />
    <Card className="mb-4 p-4">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await uptimeApi.create(projectId, url, interval); setUrl('') }) }}>
        <Input className="min-w-56 flex-1" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://your-app.com/health" aria-label="Monitor URL" />
        <select className="rounded-md border border-slate-200 bg-transparent px-2 text-xs" value={interval} onChange={(event) => setIntervalSeconds(Number(event.target.value))} aria-label="Check interval">
          <option value={60}>Every 1 min</option><option value={300}>Every 5 min</option><option value={900}>Every 15 min</option>
        </select>
        <Button type="submit" disabled={saving}>Add monitor</Button>
      </form>
    </Card>
    {error && <p role="alert" className="mb-3 text-xs text-red-700">{error}</p>}
    {monitors === null ? (!error && <LoadingState label="Loading monitors…" />) : monitors.length === 0 ? <Card><EmptyState title="No monitors yet" description="Add your app's health URL to start checking it." /></Card> : <div className="space-y-3">{monitors.map((monitor) => <Card key={monitor.id} className="flex flex-wrap items-center gap-4 p-4 text-xs">
      <span className={`w-16 font-bold uppercase ${colors[monitor.status]}`}>{monitor.status}</span>
      <div className="min-w-0 flex-1"><div className="break-all font-medium">{monitor.url}</div><div className="text-slate-500">Last checked: {monitor.last_checked_at ? new Date(monitor.last_checked_at).toLocaleString() : 'not yet'}</div></div>
      <span>24h {percent(monitor.uptime_24h)}</span><span>7d {percent(monitor.uptime_7d)}</span><span>30d {percent(monitor.uptime_30d)}</span>
      <Button size="icon-sm" variant="ghost" disabled={saving} aria-label={`Delete monitor ${monitor.url}`} onClick={() => { if (window.confirm('Delete this monitor and its history?')) void run(() => uptimeApi.remove(projectId, monitor.id)) }}><Trash2 className="size-3.5" /></Button>
    </Card>)}</div>}
  </>
}
