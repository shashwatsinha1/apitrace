import { createContext, useContext } from 'react'
import type { Project } from '@/features/projects/projects-api'

export type TimeRange = 'Last hour' | '24 hours' | '7 days' | '30 days'

export interface WorkspaceUIContextValue {
  projectId: string
  setProjectId: (projectId: string) => void
  projects: Project[]
  projectsLoading: boolean
  projectsError: string | null
  reloadProjects: () => Promise<void>
  timeRange: TimeRange
  setTimeRange: (timeRange: TimeRange) => void
  refreshLabel: string
  refreshPreview: () => void
}

export const WorkspaceUIContext = createContext<WorkspaceUIContextValue | null>(null)

export function useWorkspaceUI() {
  const value = useContext(WorkspaceUIContext)
  if (!value) throw new Error('useWorkspaceUI must be used within WorkspaceUIProvider')
  return value
}
