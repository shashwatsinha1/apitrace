import { cn } from '@/lib/utils'

export type StatusKind = 'healthy' | 'warning' | 'critical' | 'active' | 'revoked' | 'resolved' | 'investigating' | 'open'

const statusStyles: Record<StatusKind, string> = {
  healthy: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  active: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  warning: 'bg-amber-50 text-amber-800 ring-amber-600/15',
  investigating: 'bg-amber-50 text-amber-800 ring-amber-600/15',
  critical: 'bg-rose-50 text-rose-700 ring-rose-600/15',
  open: 'bg-rose-50 text-rose-700 ring-rose-600/15',
  revoked: 'bg-slate-100 text-slate-500 ring-slate-500/10',
}

export function StatusBadge({ status, label, className }: { status: StatusKind; label?: string; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ring-1 ring-inset', statusStyles[status], className)}><span className="size-1.5 rounded-full bg-current opacity-70" />{label ?? status}</span>
}

const methodStyles: Record<string, string> = {
  GET: 'bg-blue-50 text-blue-700',
  POST: 'bg-violet-50 text-violet-700',
  PUT: 'bg-amber-50 text-amber-700',
  PATCH: 'bg-cyan-50 text-cyan-700',
  DELETE: 'bg-rose-50 text-rose-700',
}

export function MethodBadge({ method }: { method: string }) {
  return <span className={cn('inline-flex min-w-11 justify-center rounded px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wide', methodStyles[method] ?? 'bg-slate-100 text-slate-600')}>{method}</span>
}
