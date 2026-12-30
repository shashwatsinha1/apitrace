import type { LucideIcon } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'

interface MetricCardProps {
  label: string
  value: string
  icon: LucideIcon
  detail?: string
}

export function MetricCard({ label, value, icon: Icon, detail }: MetricCardProps) {
  return (
    <Card className="h-full min-w-0">
      <CardContent className="h-full p-4 sm:p-[18px]">
        <div className="flex items-start justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500">{label}</span>
          <span className="grid size-7 place-items-center rounded-md bg-blue-50 text-blue-600"><Icon className="size-3.5" strokeWidth={1.9} /></span>
        </div>
        <div className="mt-3 flex items-end justify-between gap-2">
          <div>
            <div className="text-[22px] font-semibold leading-none tracking-[-0.04em] text-slate-900">{value}</div>
            {detail && <div className="mt-1.5 text-[10px] text-slate-500">{detail}</div>}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
