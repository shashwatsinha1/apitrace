import type { ReactNode } from 'react'

interface SectionHeaderProps {
  title: string
  description?: string
  action?: ReactNode
  className?: string
}

export function SectionHeader({ title, description, action, className }: SectionHeaderProps) {
  return (
    <div className={`mb-4 flex flex-wrap items-end justify-between gap-3 ${className ?? ''}`}>
      <div>
        <h2 className="text-[13px] font-semibold tracking-tight text-slate-900">{title}</h2>
        {description && <p className="mt-1 text-[11px] text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  )
}
