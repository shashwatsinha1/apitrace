import { useAuth } from './auth-context'
import { Navigate, Route, Routes } from 'react-router'
import { DashboardLayout } from '@/components/layout/DashboardLayout'
import { ApiKeysPage } from '@/features/api-keys/ApiKeysPage'
import { AlertsPage } from '@/features/alerts/AlertsPage'
import { EndpointsPage } from '@/features/endpoints/EndpointsPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { SignupPage } from '@/features/auth/SignupPage'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { ProjectsPage } from '@/features/projects/ProjectsPage'
import { RequestsPage } from '@/features/requests/RequestsPage'
import { LandingPage } from '@/features/landing/LandingPage'
import { UptimePage } from '@/features/uptime/UptimePage'
import { AuthProvider, GuestOnly, RequireAuth } from './auth'
import { WorkspaceUIProvider } from './providers'

function Home() {
  return useAuth().status === 'authenticated' ? <Navigate to="/overview" replace /> : <LandingPage />
}

export function App() {
  return (
    <AuthProvider>
      <WorkspaceUIProvider>
        <Routes>
          <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
          <Route path="/signup" element={<GuestOnly><SignupPage /></GuestOnly>} />
          <Route path="/" element={<Home />} />
          <Route element={<RequireAuth><DashboardLayout /></RequireAuth>}>
            <Route path="overview" element={<OverviewPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="endpoints" element={<EndpointsPage />} />
            <Route path="requests" element={<RequestsPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="uptime" element={<UptimePage />} />
            <Route path="api-keys" element={<ApiKeysPage />} />
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Route>
        </Routes>
      </WorkspaceUIProvider>
    </AuthProvider>
  )
}
