import { AlertTriangle, Inbox, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="trace-grid relative isolate grid min-h-56 place-items-center overflow-hidden px-5 py-9 text-center"><div className="relative max-w-md"><div className="mx-auto mb-3 grid size-9 place-items-center rounded-full bg-muted text-slate-500"><Inbox className="size-4" /></div><h2 className="mb-3 text-2xl font-bold leading-tight tracking-[-0.04em] text-foreground">Know what's slow before your users do</h2><h3 className="text-[12px] font-semibold text-slate-800">{title}</h3><p className="mt-1.5 text-[11px] leading-5 text-slate-500">{description}</p>{action && <div className="mt-4">{action}</div>}</div></div>
}

export function LoadingState({ label = 'Loading preview…' }: { label?: string }) {
  return <div className="flex min-h-40 items-center justify-center gap-2 text-[11px] text-slate-500"><LoaderCircle className="size-4 animate-spin text-blue-600" />{label}</div>
}

export function ErrorState({ title = 'Preview unavailable', description = 'This frontend foundation does not connect to the backend yet.' }: { title?: string; description?: string }) {
  return <div className="flex min-h-40 flex-col items-center justify-center px-4 text-center"><AlertTriangle className="mb-2 size-5 text-amber-600" /><p className="text-[12px] font-semibold text-slate-800">{title}</p><p className="mt-1 max-w-sm text-[11px] text-slate-500">{description}</p></div>
}

export function PreviewAction({ label = 'Preview only' }: { label?: string }) {
  return <Button variant="secondary" size="sm" onClick={() => undefined}>{label}</Button>
}
