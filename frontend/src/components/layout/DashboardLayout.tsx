import { Outlet } from 'react-router'
import { useState } from 'react'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

export function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  return <div className="min-h-screen bg-background text-foreground">
    <Sidebar collapsed={collapsed} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
    <div className={`min-h-screen transition-[padding] duration-200 ${collapsed ? 'lg:pl-[76px]' : 'lg:pl-[248px]'}`}>
      <Topbar onMenu={() => setMobileOpen(true)} onCollapse={() => setCollapsed((value) => !value)} collapsed={collapsed} />
      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7"><Outlet /></main>
    </div>
  </div>
}
