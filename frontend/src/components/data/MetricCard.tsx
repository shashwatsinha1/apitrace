import type { LucideIcon } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'

interface MetricCardProps {
  label: string
  value: string
  icon: LucideIcon
  detail?: string
  badge: string
}

export function MetricCard({ label, value, icon: Icon, detail, badge }: MetricCardProps) {
  return (
    <Card className="h-full min-w-0">
      <CardContent className="h-full p-3 sm:p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium text-slate-500">{label}</span>
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-blue-50 text-blue-600"><Icon className="size-3" strokeWidth={1.9} /></span>
        </div>
        <div className="mt-2.5 flex min-w-0 items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[20px] font-semibold leading-none tracking-[-0.04em] text-slate-900">{value}</div>
            {detail && <div className="mt-1.5 truncate text-[9px] text-slate-500">{detail}</div>}
          </div>
          <span className="mb-0.5 shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[8px] font-medium text-slate-500">{badge}</span>
        </div>
      </CardContent>
    </Card>
  )
}
