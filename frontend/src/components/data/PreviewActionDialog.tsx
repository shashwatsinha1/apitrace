import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export function PreviewActionDialog({ label, children, title = 'Preview action' }: { label: string; children?: ReactNode; title?: string }) {
  const [open, setOpen] = useState(false)
  return <><Button variant="secondary" size="sm" onClick={() => setOpen(true)}>{children}{label}</Button><Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogTitle>{title}</DialogTitle><DialogDescription>This control is part of the frontend preview. No account or backend data will be changed.</DialogDescription><div className="mt-4 flex justify-end"><Button size="sm" onClick={() => setOpen(false)}>Got it</Button></div></DialogContent></Dialog></>
}
