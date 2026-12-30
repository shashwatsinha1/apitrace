import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Select = SelectPrimitive.Root
export const SelectValue = SelectPrimitive.Value

export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger className={cn('inline-flex h-9 min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm outline-none transition hover:bg-slate-50 focus:ring-2 focus:ring-primary/20 data-[placeholder]:text-slate-500', className)} {...props}>
      {children}
      <SelectPrimitive.Icon><ChevronDown className="size-3.5 text-slate-400" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

export function SelectContent({ className, children, position = 'popper', ...props }: ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content className={cn('z-50 max-h-80 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-white p-1 text-slate-700 shadow-xl', className)} position={position} {...props}>
        <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-slate-400"><ChevronUp className="size-3" /></SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="flex h-6 items-center justify-center text-slate-400"><ChevronDown className="size-3" /></SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

export function SelectItem({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn('relative flex cursor-default select-none items-center rounded px-2 py-1.5 pr-8 text-[12px] outline-none data-[highlighted]:bg-blue-50 data-[highlighted]:text-blue-800 data-[disabled]:pointer-events-none data-[disabled]:opacity-50', className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <span className="absolute right-2 flex size-3.5 items-center justify-center"><SelectPrimitive.ItemIndicator><Check className="size-3.5 text-blue-600" /></SelectPrimitive.ItemIndicator></span>
    </SelectPrimitive.Item>
  )
}
