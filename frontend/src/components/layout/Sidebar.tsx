import { Activity, AlertTriangle, KeyRound, LayoutDashboard, Layers3, PanelLeftClose, Route, Settings2, X, Zap } from 'lucide-react'
import { NavLink } from 'react-router'
import { cn } from '@/lib/utils'
import { useAuth } from '@/app/auth-context'
import { userInitials } from '@/lib/user'
import { PREVIEW_WORKSPACE } from '@/mocks/dashboard-preview'

const groups = [
  { label: 'MONITORING', items: [{ to: '/overview', label: 'Overview', icon: LayoutDashboard }, { to: '/projects', label: 'Projects', icon: Layers3 }, { to: '/endpoints', label: 'Endpoints', icon: Route }, { to: '/requests', label: 'Requests', icon: Activity }, { to: '/alerts', label: 'Alerts', icon: AlertTriangle }] },
  { label: 'CONFIGURATION', items: [{ to: '/api-keys', label: 'API Keys', icon: KeyRound }, { to: '/settings', label: 'Settings', icon: Settings2 }] },
]

export function Sidebar({ collapsed, mobileOpen, onClose }: { collapsed: boolean; mobileOpen: boolean; onClose: () => void }) {
  const { user } = useAuth()
  const name = user?.name ?? 'Account'
  return <>
    {mobileOpen && <button aria-label="Close navigation" onClick={onClose} className="fixed inset-0 z-40 bg-slate-950/45 lg:hidden" />}
    <aside className={cn('fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col bg-[#101a2b] text-slate-300 transition-all duration-200 lg:translate-x-0', collapsed && 'lg:w-[76px]', mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0')}>
      <div className="flex h-[64px] items-center gap-3 border-b border-white/[0.07] px-5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-500 text-white"><Zap className="size-[17px] fill-current" /></span>
        {!collapsed && <span className="text-[16px] font-bold tracking-[-0.04em] text-white">ApiDeck</span>}
        <button onClick={onClose} className="ml-auto grid size-7 place-items-center rounded text-slate-400 hover:bg-white/10 lg:hidden" aria-label="Close sidebar"><X className="size-4" /></button>
      </div>
      <div className="border-b border-white/[0.07] px-3 py-3">
        <button className="flex w-full items-center gap-2.5 rounded-md border border-white/10 bg-white/[0.045] px-2.5 py-2 text-left hover:bg-white/[0.08]" title="Workspace preview">
          <span className="grid size-7 shrink-0 place-items-center rounded bg-indigo-400/15 text-[10px] font-bold text-indigo-200">{PREVIEW_WORKSPACE.initials}</span>
          {!collapsed && <><span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-semibold text-slate-100">{PREVIEW_WORKSPACE.name}</span><span className="block text-[9px] text-slate-500">Workspace</span></span><span className="text-slate-500">⌄</span></>}
        </button>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {groups.map((group) => <div key={group.label}><div className={cn('mb-2 px-2 text-[9px] font-bold tracking-[0.12em] text-slate-500', collapsed && 'sr-only')}>{group.label}</div><div className="space-y-0.5">{group.items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} onClick={onClose} title={collapsed ? label : undefined} className={({ isActive }) => cn('flex h-9 items-center gap-3 rounded-md px-2.5 text-[11px] font-medium transition-colors', isActive ? 'bg-blue-500/15 text-blue-300' : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100', collapsed && 'justify-center px-0')}><Icon className="size-[15px] shrink-0" strokeWidth={1.8} />{!collapsed && <span>{label}</span>}</NavLink>)}</div></div>)}
      </nav>
      <div className="border-t border-white/[0.07] p-3"><div className={cn('flex items-center gap-2.5 rounded-md px-2 py-2', collapsed && 'justify-center')}><span className="grid size-7 shrink-0 place-items-center rounded-full bg-slate-600 text-[9px] font-bold text-white">{userInitials(name)}</span>{!collapsed && <span className="min-w-0 flex-1"><span className="block truncate text-[10px] font-semibold text-slate-200">{name}</span><span className="block truncate text-[9px] text-slate-400">{user?.email ?? ''}</span></span>}<PanelLeftClose className={cn('size-3.5 text-slate-500', collapsed && 'hidden')} /></div></div>
    </aside>
  </>
}
