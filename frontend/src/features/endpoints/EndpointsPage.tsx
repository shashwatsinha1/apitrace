import { useState } from 'react'
import { Search } from 'lucide-react'
import { DataTable, type DataColumn } from '@/components/data/DataTable'
import { MethodBadge } from '@/components/data/StatusBadge'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { MOCK_ENDPOINTS } from '@/mocks/dashboard-preview'
import type { EndpointPreview } from '@/types/observability'

const columns: DataColumn<EndpointPreview>[] = [
  { key: 'endpoint', header: 'Endpoint', cell: (row) => <div className="flex items-center gap-2"><MethodBadge method={row.method} /><span className="font-mono text-[10px] text-slate-800">{row.route}</span></div> },
  { key: 'requests', header: 'Requests', className: 'text-right', cell: (row) => row.requests.toLocaleString() },
  { key: 'error', header: 'Error rate', className: 'text-right', cell: (row) => row.errorRate },
  { key: 'avg', header: 'Avg latency', className: 'text-right', cell: (row) => row.averageLatency },
  { key: 'p95', header: 'P95 latency', className: 'text-right', cell: (row) => row.p95Latency },
  { key: 'trend', header: 'Trend', cell: (row) => <span className={row.trend === 'up' ? 'text-amber-700' : 'text-emerald-700'}>● {row.trend === 'flat' ? 'Stable' : row.trend === 'up' ? 'Elevated' : 'Improving'}</span> },
]

export function EndpointsPage() {
  const [search, setSearch] = useState('')
  const rows = MOCK_ENDPOINTS.filter((row) => `${row.route} ${row.method}`.toLowerCase().includes(search.toLowerCase()))
  return <><SectionHeader title="Endpoints" description="Route-level performance from the illustrative dataset." /><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div className="relative w-full max-w-xs"><Search className="absolute left-2.5 top-2.5 size-3.5 text-slate-400" /><Input className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter endpoints…" /></div><span className="text-[10px] text-slate-500">{rows.length} routes</span></div><Card><DataTable columns={columns} rows={rows} rowKey={(row) => row.method + row.route} /></Card></>
}
