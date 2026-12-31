import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { projectsApi } from './projects-api'

export function ProjectSlackSettings({ projectId }: { projectId: string }) {
  const [configured, setConfigured] = useState(false)
  const [available, setAvailable] = useState(true)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void projectsApi.slackWebhookStatus(projectId).then((result) => {
      if (active) setConfigured(result.configured)
    }).catch((error: unknown) => {
      if (!active) return
      if (error instanceof ApiError && error.code === 'slack_settings_unavailable') setAvailable(false)
      else setMessage('Could not load Slack settings.')
    })
    return () => { active = false }
  }, [projectId])

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setMessage(null)
    try { await projectsApi.setSlackWebhook(projectId, url); setConfigured(true); setUrl(''); setMessage('Webhook saved.') }
    catch (error) { setMessage(error instanceof ApiError && error.code === 'invalid_slack_webhook_url' ? 'Enter a valid HTTPS Slack incoming webhook URL.' : 'Could not save the webhook.') }
    finally { setBusy(false) }
  }

  const test = async () => {
    setBusy(true); setMessage(null)
    try { await projectsApi.testSlackWebhook(projectId); setMessage('Slack test message sent.') }
    catch (error) { setMessage(error instanceof ApiError && error.code === 'rate_limited' ? `Too many tests. Try again in ${error.retryAfterSeconds ?? 'a few'} seconds.` : 'Slack test failed. Check the saved webhook and try again.') }
    finally { setBusy(false) }
  }

  const remove = async () => {
    setBusy(true); setMessage(null)
    try { await projectsApi.removeSlackWebhook(projectId); setConfigured(false); setUrl(''); setMessage('Webhook removed.') }
    catch { setMessage('Could not remove the webhook.') }
    finally { setBusy(false) }
  }

  return <section className="mt-5 border-t border-slate-100 pt-4" aria-label="Slack notifications">
    <h3 className="text-xs font-semibold text-slate-800">Slack notifications</h3>
    <p className="mt-1 text-[10px] leading-5 text-slate-500">This project sends firing and resolved alerts to its own Slack channel. The saved URL is never shown here.</p>
    {!available ? <p className="mt-3 text-[10px] text-slate-500">Slack settings are unavailable because server encryption is not configured.</p> : <>
      <p className="mt-3 text-[10px] text-slate-600">{configured ? 'Webhook configured.' : 'No webhook configured.'}</p>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => void save(event)}>
        <Input type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder={configured ? 'Enter a replacement Slack webhook URL' : 'https://hooks.slack.com/services/…'} aria-label="Slack webhook URL" className="min-w-64 flex-1" />
        <Button size="sm" type="submit" disabled={busy || !url.trim()}>{configured ? 'Replace' : 'Save webhook'}</Button>
        {configured && <><Button size="sm" type="button" variant="secondary" disabled={busy} onClick={() => void test()}>Send test</Button><Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>Remove</Button></>}
      </form>
      {message && <p role="status" className="mt-2 text-[10px] text-slate-600">{message}</p>}
    </>}
  </section>
}
