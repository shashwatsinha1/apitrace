import { Bell, ChevronDown, Clock3, Menu, PanelLeftClose, RefreshCw } from 'lucide-react'
import { useLocation } from 'react-router'
import { useWorkspaceUI } from '@/app/workspace-ui'
import { useAuth } from '@/app/auth-context'
import { userInitials } from '@/lib/user'
import { PREVIEW_WORKSPACE } from '@/mocks/dashboard-preview'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const titles: Record<string, string> = { '/overview': 'Overview', '/projects': 'Projects', '/endpoints': 'Endpoints', '/requests': 'Requests', '/alerts': 'Alerts', '/api-keys': 'API Keys', '/settings': 'Settings' }

export function Topbar({ onMenu, onCollapse, collapsed }: { onMenu: () => void; onCollapse: () => void; collapsed: boolean }) {
  const location = useLocation()
  const { user, logout } = useAuth()
  const { projectId, setProjectId, projects, projectsLoading, timeRange, setTimeRange, refreshLabel, refreshPreview } = useWorkspaceUI()
  const title = titles[location.pathname] ?? 'Overview'
  const usesPreviewData = ['/endpoints', '/alerts', '/settings'].includes(location.pathname)
  return <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
    <div className="flex min-h-[62px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3"><button className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-slate-100 lg:hidden" onClick={onMenu} aria-label="Open navigation"><Menu className="size-4" /></button><button className="hidden size-7 place-items-center rounded text-slate-400 hover:bg-slate-100 lg:grid" onClick={onCollapse} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}><PanelLeftClose className="size-3.5" /></button><div className="min-w-0"><div className="truncate text-[9px] font-medium text-slate-400"><span className="text-slate-600">{PREVIEW_WORKSPACE.name}</span><span className="px-1.5">/</span><span className="text-slate-600">{projects.find((project) => project.id === projectId)?.name ?? (projectsLoading ? 'Loading project…' : 'No project selected')}</span><span className="px-1.5">/</span>{title}</div><h1 className="truncate text-[15px] font-semibold tracking-[-0.025em] text-slate-900">{title}</h1></div></div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <div className="hidden items-center gap-2 md:flex"><Select value={projectId || undefined} onValueChange={setProjectId}><SelectTrigger className="h-8 w-[154px] text-[10px]" aria-label="Project" disabled={projectsLoading || projects.length === 0}><SelectValue placeholder={projectsLoading ? 'Loading projects…' : 'No projects'} /></SelectTrigger><SelectContent>{projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}</SelectContent></Select><Select value={timeRange} onValueChange={(value) => setTimeRange(value as typeof timeRange)}><SelectTrigger className="h-8 w-[118px] text-[10px]"><Clock3 className="size-3.5 text-slate-400" /><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Last hour">Last hour</SelectItem><SelectItem value="24 hours">Last 24 hours</SelectItem><SelectItem value="7 days">Last 7 days</SelectItem><SelectItem value="30 days">Last 30 days</SelectItem></SelectContent></Select></div>
        <Button variant="secondary" size="icon-sm" aria-label="Refresh preview" onClick={refreshPreview} title={refreshLabel}><RefreshCw className="size-3.5" /></Button><button className="relative hidden size-8 place-items-center rounded-md text-slate-500 hover:bg-slate-100 sm:grid" aria-label="Notifications preview"><Bell className="size-4" /><span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-rose-500" /></button><DropdownMenu><DropdownMenuTrigger className="flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-1.5 hover:bg-slate-50" aria-label={`Account: ${user?.name ?? 'User'}`}><span className="grid size-6 place-items-center rounded-full bg-[#dfe9ff] text-[8px] font-bold text-blue-700">{userInitials(user?.name ?? '')}</span><ChevronDown className="hidden size-3 text-slate-400 sm:block" /></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>{user?.name ?? 'Account'}</DropdownMenuLabel>{user?.email && <DropdownMenuItem disabled>{user.email}</DropdownMenuItem>}<DropdownMenuSeparator /><DropdownMenuItem onSelect={logout}>Sign out</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      </div>
    </div>
    {usesPreviewData && <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-1.5 text-[9px] font-medium text-slate-500 sm:px-6 lg:px-8"><span className="size-1.5 rounded-full bg-blue-500" />Preview data · Not connected to backend</div>}
  </header>
}
