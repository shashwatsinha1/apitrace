import { useCallback, useState } from 'react'
import { FolderKanban, Trash2 } from 'lucide-react'
import { useAuth } from '@/app/auth-context'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { EmptyState, ErrorState, LoadingState } from '@/components/data/States'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ApiError } from '@/lib/api-client'
import { projectsApi, type Project } from './projects-api'
import { ProjectSlackSettings } from './ProjectSlackSettings'

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_project_name') return 'Project names must be between 1 and 100 characters.'
    if (error.code === 'network_error') return 'Could not reach the project service. Check your connection and try again.'
  }
  return 'The project request failed. Try again.'
}

export function ProjectsPage() {
  const { status } = useAuth()
  const { projects, projectsLoading, projectsError, reloadProjects, projectId, setProjectId } = useWorkspaceUI()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [detail, setDetail] = useState<Project | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')

  const openDetails = useCallback(async (project: Project) => {
    if (status !== 'authenticated') return
    setDetailLoading(true)
    setActionError(null)
    try { setDetail((await projectsApi.get(project.id)).project) }
    catch (error) { setActionError(errorMessage(error)) }
    finally { setDetailLoading(false) }
  }, [status])

  const createProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (status !== 'authenticated' || saving) return
    setSaving(true); setActionError(null)
    try {
      const project = (await projectsApi.create(name)).project
      setName(''); setDialogOpen(false)
      await reloadProjects()
      setProjectId(project.id)
      setDetail(project)
    } catch (error) { setActionError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const renameProject = async (id: string) => {
    if (status !== 'authenticated' || saving) return
    setSaving(true); setActionError(null)
    try { const updated = (await projectsApi.rename(id, editName)).project; setEditingId(null); if (detail?.id === id) setDetail(updated); await reloadProjects() }
    catch (error) { setActionError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const deleteProject = async (project: Project) => {
    if (status !== 'authenticated' || saving || !window.confirm(`Delete “${project.name}”?`)) return
    setSaving(true); setActionError(null)
    try { await projectsApi.remove(project.id); if (detail?.id === project.id) setDetail(null); await reloadProjects() }
    catch (error) { setActionError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const columns: DataColumn<Project>[] = [
    { key: 'project', header: 'Project', cell: (row) => <div className="flex items-center gap-2.5"><span className="grid size-8 place-items-center rounded-md bg-blue-50 text-blue-600"><FolderKanban className="size-4" /></span><span><b className="block text-[11px] text-slate-800">{row.name}</b><span className="text-[9px] text-slate-400">ID {row.id}</span></span></div> },
    { key: 'created', header: 'Created', cell: (row) => <span className="text-slate-500">{new Date(row.created_at).toLocaleDateString()}</span> },
    { key: 'updated', header: 'Updated', cell: (row) => <span className="text-slate-500">{new Date(row.updated_at).toLocaleDateString()}</span> },
    { key: 'actions', header: '', className: 'w-48', cell: (row) => <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>{editingId === row.id ? <><Input aria-label="Project name" value={editName} onChange={(event) => setEditName(event.target.value)} className="h-7 w-32" /><Button size="sm" disabled={saving} onClick={() => void renameProject(row.id)}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button></> : <><Button size="sm" variant="ghost" onClick={() => { setEditingId(row.id); setEditName(row.name); setActionError(null) }}>Rename</Button><Button size="sm" variant="ghost" onClick={() => void openDetails(row)}>Details</Button><Button size="icon-sm" variant="ghost" aria-label={`Delete ${row.name}`} onClick={() => void deleteProject(row)}><Trash2 className="size-4" /></Button></>}</div> },
  ]

  return <>
    <SectionHeader title="Projects" description="Organize your API services and select the project used across the dashboard." action={<Button onClick={() => { setActionError(null); setDialogOpen(true) }}>New project</Button>} />
    {actionError && <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{actionError}</p>}
    <Card>{projectsLoading && projects.length === 0 ? <LoadingState label="Loading projects…" /> : projectsError && projects.length === 0 ? <ErrorState title="Projects unavailable" description={projectsError} /> : <DataTable columns={columns} rows={projects} rowKey={(row) => row.id} onRowClick={(row) => { setProjectId(row.id); void openDetails(row) }} empty={<EmptyState title="No projects yet" description="Create a project to start organizing your API services." action={<Button onClick={() => setDialogOpen(true)}>Create project</Button>} />} />}</Card>
    {(projectsError || projects.length > 0) && <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">{projectsError ? <span role="alert">{projectsError}</span> : <span>{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span>}<Button size="sm" variant="ghost" onClick={() => void reloadProjects()}>Refresh</Button></div>}
    {detail && <Card className="mt-4 p-4"><div className="flex items-start justify-between"><div><h2 className="text-sm font-semibold">{detail.name}</h2><p className="mt-1 text-[11px] text-slate-500">Project ID: {detail.id}</p></div><Button size="sm" variant="ghost" onClick={() => setDetail(null)}>Close</Button></div><dl className="mt-4 grid gap-3 text-[11px] sm:grid-cols-2"><div><dt className="text-slate-400">Created</dt><dd className="mt-1">{new Date(detail.created_at).toLocaleString()}</dd></div><div><dt className="text-slate-400">Last updated</dt><dd className="mt-1">{new Date(detail.updated_at).toLocaleString()}</dd></div><div><dt className="text-slate-400">Dashboard selection</dt><dd className="mt-1">{projectId === detail.id ? 'Selected' : <Button size="sm" variant="secondary" onClick={() => setProjectId(detail.id)}>Select project</Button>}</dd></div></dl><ProjectSlackSettings key={detail.id} projectId={detail.id} /></Card>}
    {detailLoading && <LoadingState label="Loading project details…" />}
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent><DialogTitle>Create project</DialogTitle><DialogDescription>Choose a name between 1 and 100 characters.</DialogDescription><form className="mt-4 space-y-3" onSubmit={(event) => void createProject(event)}><Input autoFocus maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} placeholder="Project name" aria-label="Project name" /><div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={saving || !name.trim()}>{saving ? 'Creating…' : 'Create project'}</Button></div></form></DialogContent></Dialog>
  </>
}
