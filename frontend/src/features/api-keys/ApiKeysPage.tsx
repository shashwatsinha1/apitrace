import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, KeyRound, RotateCw, Trash2 } from 'lucide-react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { StatusBadge } from '@/components/data/StatusBadge'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/api-client'
import { apiKeysApi, type ApiKeyRecord, type IssuedApiKey } from './api-keys-api'

function requestError(error: unknown) {
  if (error instanceof ApiError && error.code === 'network_error') return 'Could not reach the API key service. Check your connection and try again.'
  return 'The API key request failed. Try again.'
}

export function ApiKeysPage() {
  const { projectId, projects, projectsLoading } = useWorkspaceUI()
  if (!projectId) return <><SectionHeader title="API Keys" description="Manage keys for the currently selected project." />{projectsLoading ? <LoadingState label="Loading projects…" /> : <Card><EmptyState title="Select a project first" description="Create or select a project before managing its API keys." /></Card>}</>
  return <ProjectApiKeys key={projectId} projectId={projectId} projectName={projects.find((project) => project.id === projectId)?.name ?? 'Selected project'} />
}

function ProjectApiKeys({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { accessToken } = useAuth()
  const [keys, setKeys] = useState<ApiKeyRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [keyName, setKeyName] = useState('Default')
  const [issued, setIssued] = useState<IssuedApiKey | null>(null)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const reload = useCallback(async () => {
    if (!accessToken) return
    setLoading(true); setError(null)
    try { setKeys((await apiKeysApi.list(accessToken, projectId)).api_keys) }
    catch (cause) { setError(requestError(cause)) }
    finally { setLoading(false) }
  }, [accessToken, projectId])

  useEffect(() => { void Promise.resolve().then(reload) }, [reload])

  const closeDialog = (open: boolean) => {
    if (!open && creating) return
    setDialogOpen(open)
    if (!open) { setIssued(null); setCopied(false); setKeyName('Default'); setActionError(null) }
  }

  const createKey = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!accessToken || saving) return
    setSaving(true); setCreating(true); setActionError(null)
    try {
      const result = await apiKeysApi.create(accessToken, projectId, keyName)
      setCreating(false)
      setIssued(result)
      setCopied(false)
      await reload()
    } catch (cause) { setActionError(requestError(cause)) }
    finally { setSaving(false); setCreating(false) }
  }

  const rotateKey = async (record: ApiKeyRecord) => {
    if (!accessToken || saving || !window.confirm(`Rotate “${record.name}”? The current key will be revoked and stop working.`)) return
    setSaving(true); setActionError(null)
    try {
      const result = await apiKeysApi.rotate(accessToken, projectId, record.id, record.name)
      setIssued(result); setDialogOpen(true); setCopied(false); await reload()
    } catch (cause) { setActionError(requestError(cause)) }
    finally { setSaving(false) }
  }

  const revokeKey = async (record: ApiKeyRecord) => {
    if (!accessToken || saving || !window.confirm(`Revoke “${record.name}”? This key will stop working.`)) return
    setSaving(true); setActionError(null)
    try { await apiKeysApi.revoke(accessToken, projectId, record.id); await reload() }
    catch (cause) { setActionError(requestError(cause)) }
    finally { setSaving(false) }
  }

  const copyIssuedKey = async () => {
    if (!issued) return
    try { await navigator.clipboard.writeText(issued.api_key); setCopied(true) }
    catch { setActionError('Could not copy the key. Check clipboard permissions and try again.') }
  }

  const columns: DataColumn<ApiKeyRecord>[] = [
    { key: 'name', header: 'Key name', cell: (row) => <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded bg-blue-50 text-blue-600"><KeyRound className="size-3.5" /></span><span className="font-medium text-slate-700">{row.name}</span></div> },
    { key: 'prefix', header: 'Key prefix', cell: (row) => <span className="font-mono text-[10px] text-slate-500">{row.key_prefix}••••</span> },
    { key: 'created', header: 'Created', cell: (row) => <span className="text-slate-500">{new Date(row.created_at).toLocaleDateString()}</span> },
    { key: 'last', header: 'Last used', cell: (row) => <span className="text-slate-500">{row.last_used_at ? new Date(row.last_used_at).toLocaleString() : 'Never'}</span> },
    { key: 'status', header: 'Status', cell: (row) => <StatusBadge status={row.revoked_at ? 'revoked' : 'active'} /> },
    { key: 'actions', header: '', className: 'w-28', cell: (row) => row.revoked_at ? null : <div className="flex justify-end gap-1"><Button size="icon-sm" variant="ghost" aria-label={`Rotate ${row.name}`} title="Rotate key" disabled={saving} onClick={() => void rotateKey(row)}><RotateCw className="size-3.5" /></Button><Button size="icon-sm" variant="ghost" aria-label={`Revoke ${row.name}`} title="Revoke key" disabled={saving} onClick={() => void revokeKey(row)}><Trash2 className="size-3.5" /></Button></div> },
  ]

  return <>
    <SectionHeader title="API Keys" description={`Manage API keys for ${projectName}. Full secrets are shown only when a key is issued.`} action={<Button onClick={() => { setActionError(null); setDialogOpen(true) }}>Create API key</Button>} />
    {actionError && <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{actionError}</p>}
    <Card className="mb-4 flex gap-3 border-amber-200 bg-amber-50/50 p-4"><KeyRound className="mt-0.5 size-4 shrink-0 text-amber-700" /><p className="text-[10px] leading-5 text-amber-900">Copy a new key now. Its full value is shown only once and is not saved by this page.</p></Card>
    <Card>{loading && keys.length === 0 ? <LoadingState label="Loading API keys…" /> : error && keys.length === 0 ? <ErrorState title="API keys unavailable" description={error} /> : <DataTable columns={columns} rows={keys} rowKey={(row) => row.id} empty={<EmptyState title="No API keys yet" description={`Create a key for ${projectName} to authenticate requests from your integration.`} action={<Button onClick={() => setDialogOpen(true)}>Create API key</Button>} />} />}</Card>
    {(error || keys.length > 0) && <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">{error ? <span role="alert">{error}</span> : <span>{keys.length} {keys.length === 1 ? 'key' : 'keys'}</span>}<Button size="sm" variant="ghost" onClick={() => void reload()}>Refresh</Button></div>}
    <Dialog open={dialogOpen} onOpenChange={closeDialog}><DialogContent><DialogTitle>{issued ? 'Copy your API key' : 'Create API key'}</DialogTitle><DialogDescription>{issued ? 'This full key will not be shown again after you close this dialog.' : 'Choose a name for this project key (up to 80 characters).'}</DialogDescription>{issued ? <div className="mt-4 space-y-3"><div className="rounded-md border border-amber-200 bg-amber-50 p-3"><p className="mb-2 text-[10px] font-semibold text-amber-900">Save this key now</p><code className="block break-all font-mono text-[11px] text-slate-800">{issued.api_key}</code></div><Button className="w-full" onClick={() => void copyIssuedKey()}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? 'Copied' : 'Copy API key'}</Button></div> : <form className="mt-4 space-y-3" onSubmit={(event) => void createKey(event)}><Input autoFocus maxLength={80} required value={keyName} onChange={(event) => setKeyName(event.target.value)} aria-label="API key name" />{actionError && <p role="alert" className="text-xs text-red-700">{actionError}</p>}<div className="flex justify-end gap-2"><Button variant="secondary" disabled={creating} onClick={() => closeDialog(false)}>Cancel</Button><Button type="submit" disabled={saving || !keyName.trim()}>{saving ? 'Creating…' : 'Create key'}</Button></div></form>}</DialogContent></Dialog>
  </>
}
