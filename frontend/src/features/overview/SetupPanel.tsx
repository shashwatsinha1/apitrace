import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ApiError } from '@/lib/api-client'
import { requestsApi } from '@/features/requests/requests-api'
import {
  getSetupConnectionResult,
  getSetupPanelCollapsedAfterCheck,
  getSetupPanelCollapsedAfterFailure,
  SETUP_PANEL_DEFAULT_COLLAPSED,
  type SetupConnectionResult,
} from './setup-check'

function requestError(cause: unknown) {
  return cause instanceof ApiError && cause.code === 'network_error'
    ? 'Could not reach the request service. Check your connection and try again.'
    : 'Could not check the project connection. Try again.'
}

const integrationSnippet = `import express from 'express'
import { waitUntil } from '@vercel/functions'
import { apiTracker } from 'apitrace-sdk'

const app = express()

// Register the tracker before your API routes.
app.use(apiTracker({
  apiKey: process.env.APITRACE_API_KEY,
  trackerUrl: 'https://apitrace-api-f9lq.onrender.com',
  waitUntil,
}))

app.get('/users/:id', (req, res) => res.json({ id: req.params.id }))
app.listen(3000)`

export function SetupPanel({ projectId }: { projectId: string }) {
  const [collapsed, setCollapsed] = useState(SETUP_PANEL_DEFAULT_COLLAPSED)
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<SetupConnectionResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)
  const manuallyToggled = useRef(false)

  useEffect(() => {
    let active = true
    let sequence = 0
    const checkConnection = async (showLoading: boolean) => {
      const currentSequence = ++sequence
      if (showLoading) {
        setChecking(true)
        setError(null)
      }
      try {
        const response = await requestsApi.list(projectId, { page: 1, method: '', status: '', route: '' })
        if (!active || currentSequence !== sequence) return
        const nextResult = getSetupConnectionResult(response.requests[0])
        setResult(nextResult)
        setCollapsed((current) => getSetupPanelCollapsedAfterCheck(nextResult, manuallyToggled.current, current))
      } catch (cause) {
        if (active && currentSequence === sequence) {
          setError(requestError(cause))
          setCollapsed((current) => getSetupPanelCollapsedAfterFailure(current))
        }
      } finally {
        if (active && currentSequence === sequence) setChecking(false)
      }
    }

    void checkConnection(true)
    const refreshTimer = window.setInterval(() => { void checkConnection(false) }, 60_000)
    return () => {
      active = false
      window.clearInterval(refreshTimer)
    }
  }, [projectId, retryCount])

  const retryConnectionCheck = () => {
    setError(null)
    setRetryCount((count) => count + 1)
  }

  const toggleCollapsed = () => {
    manuallyToggled.current = true
    setCollapsed((current) => !current)
  }

  const subtitle = error && collapsed
    ? 'Could not check the connection. Open setup to retry.'
    : collapsed && checking
      ? 'Checking whether this project has received data.'
      : collapsed && result?.kind === 'empty'
        ? 'No data received yet. Open setup to view the steps.'
        : collapsed && (result?.kind === 'recent' || result?.kind === 'stale')
          ? `Latest request ${result.elapsed}. Open setup to view integration details.`
          : collapsed
            ? 'Setup steps and connection check are hidden.'
            : 'Follow these steps to start receiving request data for this project.'

  return <Card className="mb-5 overflow-hidden border-blue-200/15 bg-card">
    <div className="border-b border-border px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-sm font-semibold text-foreground">Set up ApiTrace</h2><p className="mt-1 text-[11px] text-slate-500">{subtitle}</p></div>
        <div className="flex items-center gap-3">
          <Link to="/api-keys" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-300 hover:text-blue-200">Manage API keys <ExternalLink className="size-3" /></Link>
          <Button size="sm" variant="secondary" aria-expanded={!collapsed} aria-controls="setup-panel-content" onClick={toggleCollapsed}>{collapsed ? 'Open setup' : 'Close setup'}</Button>
        </div>
      </div>
      <div id="setup-panel-content" hidden={collapsed}>
      <ol className="mt-4 grid gap-2 text-[11px] text-slate-300 sm:grid-cols-2 lg:grid-cols-4">
        <li className="rounded-md border border-border bg-background/40 p-2.5"><span className="mr-2 text-blue-300">1.</span>Create an API key for this project.</li>
        <li className="rounded-md border border-border bg-background/40 p-2.5"><span className="mr-2 text-blue-300">2.</span>Set <code className="font-mono text-slate-100">APITRACE_API_KEY</code> in your hosting environment variables.</li>
        <li className="rounded-md border border-border bg-background/40 p-2.5"><span className="mr-2 text-blue-300">3.</span>Redeploy so the new environment variable is available.</li>
        <li className="rounded-md border border-border bg-background/40 p-2.5"><span className="mr-2 text-blue-300">4.</span>Send one request to your API.</li>
      </ol>

    <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(220px,0.55fr)]">
      <div className="min-w-0">
        <h3 className="mb-2 text-[11px] font-semibold text-slate-200">Express integration</h3>
        <pre className="mb-2 overflow-x-auto rounded-md border border-border bg-background p-3 text-[10px] leading-relaxed text-blue-200"><code>npm install apitrace-sdk{`\n`}npm install @vercel/functions # Vercel only</code></pre>
        <pre className="overflow-x-auto rounded-md border border-border bg-background p-3 text-[10px] leading-relaxed text-slate-300"><code>{integrationSnippet}</code></pre>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">Vercel delivery uses the optional <code className="font-mono">waitUntil</code> hook and requires <code className="font-mono">apitrace-sdk</code> 1.2.0 or later. Long-running Node servers can omit the hook.</p>
      </div>
      <div className="flex flex-col items-start gap-3">
        <div><h3 className="text-[11px] font-semibold text-slate-200">Check connection</h3><p className="mt-1 text-[10px] leading-relaxed text-slate-500">Checks the latest request received by ApiTrace. A successful check only confirms data arrived at the time shown.</p></div>
        <Button size="sm" onClick={retryConnectionCheck} disabled={checking}>{checking ? 'Checking…' : 'Check connection'}</Button>
        {checking && <p className="text-[11px] text-slate-400" role="status">Checking for received requests…</p>}
        {error && <p className="text-[11px] text-red-300" role="alert">{error}</p>}
        {result?.kind === 'empty' && <p className="text-[11px] text-amber-200" role="status">No data received yet. Send one request after setup, then check again.</p>}
        {result?.kind === 'invalid' && <p className="text-[11px] text-red-300" role="alert">The latest request has an invalid timestamp. Try again.</p>}
        {result && (result.kind === 'recent' || result.kind === 'stale') && <p className={`text-[11px] leading-relaxed ${result.kind === 'stale' ? 'text-amber-200' : 'text-emerald-300'}`} role="status">Latest request received {result.elapsed} ({new Date(result.receivedAt).toLocaleString()}).{result.kind === 'stale' ? ' This is older than 24 hours and does not confirm the current setup.' : ' Data has reached ApiTrace recently.'}</p>}
        <p className="mt-auto text-[10px] leading-relaxed text-slate-500">For serverless delivery, pass Vercel <code className="font-mono">waitUntil</code> as shown. Long-running Node servers can omit it and keep the default batching behavior.</p>
      </div>
      </div>
      </div>
    </div>
  </Card>
}
