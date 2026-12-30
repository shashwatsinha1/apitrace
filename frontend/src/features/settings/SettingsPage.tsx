import { Bell, Globe2, ShieldCheck, UserRound } from 'lucide-react'
import { PreviewActionDialog } from '@/components/data/PreviewActionDialog'
import { SectionHeader } from '@/components/data/SectionHeader'
import { Card } from '@/components/ui/card'

const groups = [{ title: 'Workspace', description: 'Workspace name, region and team defaults.', icon: Globe2 }, { title: 'Profile', description: 'Personal display name, email and preferences.', icon: UserRound }, { title: 'Notifications', description: 'Delivery preferences for monitoring alerts.', icon: Bell }, { title: 'Security', description: 'Session controls and access policies.', icon: ShieldCheck }]

export function SettingsPage() {
  return <><SectionHeader title="Settings" description="Workspace preferences preview. No settings are persisted." /><div className="grid gap-3 md:grid-cols-2">{groups.map(({ title, description, icon: Icon }) => <Card key={title} className="flex items-start gap-3 p-4"><span className="grid size-8 place-items-center rounded-md bg-slate-100 text-slate-600"><Icon className="size-4" /></span><div className="flex-1"><h3 className="text-[11px] font-semibold">{title}</h3><p className="mt-1 text-[10px] leading-5 text-slate-500">{description}</p></div><PreviewActionDialog label="Edit" title={`${title} settings`} /></Card>)}</div></>
}
