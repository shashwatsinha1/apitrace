import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from './auth-context'
import { ApiError } from '@/lib/api-client'
import { projectsApi, type Project } from '@/features/projects/projects-api'
import { WorkspaceUIContext, type TimeRange, type WorkspaceUIContextValue } from './workspace-ui'

export function WorkspaceUIProvider({ children }: { children: ReactNode }) {
  const { accessToken, status } = useAuth()
  const [projectId, setProjectIdState] = useState(() => {
    try { return window.localStorage.getItem('apitrace.selected-project') ?? '' } catch { return '' }
  })
  const [projects, setProjects] = useState<Project[]>([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [projectsError, setProjectsError] = useState<string | null>(null)
  const [timeRange, setTimeRange] = useState<TimeRange>('24 hours')
  const [refreshLabel, setRefreshLabel] = useState('Preview snapshot')

  const setProjectId = useCallback((id: string) => {
    setProjectIdState(id)
    try { window.localStorage.setItem('apitrace.selected-project', id) } catch { /* selection remains in memory */ }
  }, [])

  const reloadProjects = useCallback(async () => {
    if (!accessToken) return
    setProjectsLoading(true)
    setProjectsError(null)
    try {
      const response = await projectsApi.list(accessToken)
      setProjects(response.projects)
      setProjectIdState((current) => {
        const next = response.projects.some((project) => project.id === current) ? current : response.projects[0]?.id ?? ''
        try { if (next) window.localStorage.setItem('apitrace.selected-project', next); else window.localStorage.removeItem('apitrace.selected-project') } catch { /* selection remains in memory */ }
        return next
      })
    } catch (error) {
      setProjectsError(error instanceof ApiError && error.code === 'network_error' ? 'Could not reach the project service. Check your connection and try again.' : 'Could not load projects. Try again.')
    } finally { setProjectsLoading(false) }
  }, [accessToken])

  useEffect(() => {
    if (status === 'authenticated') void Promise.resolve().then(reloadProjects)
  }, [reloadProjects, status])

  const value = useMemo<WorkspaceUIContextValue>(() => ({
    projectId,
    setProjectId,
    projects,
    projectsLoading,
    projectsError,
    reloadProjects,
    timeRange,
    setTimeRange,
    refreshLabel,
    refreshPreview: () => setRefreshLabel('Preview · just now'),
  }), [projectId, setProjectId, projects, projectsLoading, projectsError, reloadProjects, timeRange, refreshLabel])

  return <WorkspaceUIContext.Provider value={value}>{children}</WorkspaceUIContext.Provider>
}
