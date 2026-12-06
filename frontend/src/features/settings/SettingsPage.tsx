import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, Upload } from 'lucide-react'
import { Page } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'
import { Banner, PageHeader } from '../../components/ui/Display'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { Field, Input, Select, Toggle } from '../../components/ui/Form'
import { useToast } from '../../components/ui/Toast'
import { useWorkspace } from '../../data/hooks'
import { deleteAllWorkspaceData, deleteNotesPermanently, importWorkspace, updateProfile, updateSettings } from '../../data/repository'
import { download, noteToMarkdown, safeName, validateImport, workspaceToJson, workspaceToMarkdown, type ImportResult } from '../../data/exporters'
import { allTimezones } from '../../data/time'
import { disablePush, enablePush, pushState, type PushState } from '../../lib/push'

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`s-${title}`} className="rounded-xl border border-line bg-surface">
      <div className="border-b border-line px-5 py-3.5">
        <h2 id={`s-${title}`} className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      <div className="space-y-2 px-5 py-4">{children}</div>
    </section>
  )
}

type Pending = 'import' | 'trash' | 'all' | null

export function SettingsPage() {
  const ws = useWorkspace()
  const toast = useToast()
  const tzs = useMemo(() => allTimezones(), [])
  const [name, setName] = useState(ws.profile.name)
  const [timezone, setTimezone] = useState(ws.profile.timezone)
  const [exportId, setExportId] = useState(ws.notes.find((n) => !n.deletedAt)?.id ?? '')
  const [imported, setImported] = useState<ImportResult | null>(null)
  const [importName, setImportName] = useState('')
  const [pending, setPending] = useState<Pending>(null)
  const file = useRef<HTMLInputElement>(null)
  const s = ws.settings
  const trash = ws.notes.filter((n) => n.deletedAt)
  const selected = ws.notes.find((n) => n.id === exportId)
  const [push, setPush] = useState<PushState | 'busy'>('unconfigured')
  useEffect(() => { void pushState().then(setPush) }, [])
  const togglePush = async () => {
    const was = push
    setPush('busy')
    try {
      if (was === 'on') { await disablePush(); setPush('off'); toast('Background reminders turned off on this device') }
      else { const r = await enablePush(); setPush(r); toast(r === 'on' ? 'Background reminders enabled on this device' : r === 'denied' ? 'Notifications are blocked in your browser settings' : 'Background reminders were not enabled') }
    } catch { setPush(was); toast('Could not change background reminders. Try again.') }
  }
  const notifPerm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setImportName(f.name)
    if (f.size > 20 * 1024 * 1024) return setImported({ ok: false, errors: ['File is larger than 20 MB.'] })
    setImported(validateImport(await f.text()))
  }

  return (
    <Page>
      <PageHeader title="Settings" subtitle="Account, preferences, privacy and your data." />
      <div className="space-y-6">
        <Section title="Profile" description="Your account details.">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); updateProfile({ name: name.trim() || ws.profile.name, timezone }); toast('Profile saved') }}>
            <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Field label="Email" hint="Managed by your sign-in">{(id) => <Input id={id} value={ws.profile.email} readOnly />}</Field>
            <div className="sm:col-span-2">
              <Field label="Time zone" hint="Used for “today”, overdue calculations and the calendar.">{(id) => <Select id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)}>{(tzs.includes(timezone) ? tzs : [timezone, ...tzs]).map((z) => <option key={z}>{z}</option>)}</Select>}</Field>
            </div>
            <div><Button type="submit" variant="primary">Save profile</Button></div>
          </form>
        </Section>

        <Section title="Appearance">
          <div className="flex items-center justify-between gap-4 py-2">
            <div>
              <label htmlFor="theme-select" className="text-sm font-medium text-ink">Theme</label>
              <p className="text-xs text-muted">Choose how MindFlow looks.</p>
            </div>
            <div className="w-40 shrink-0">
              <Select id="theme-select" value={s.theme} onChange={(e) => updateSettings({ theme: e.target.value as typeof s.theme })}><option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option></Select>
            </div>
          </div>
        </Section>

        <Section title="Accessibility">
          <Toggle checked={s.largeText} onChange={(v) => updateSettings({ largeText: v })} label="Larger text" description="Increases the base font size by 12%." />
          <Toggle checked={s.highContrast} onChange={(v) => updateSettings({ highContrast: v })} label="High contrast" description="Darker labels and stronger borders." />
          <Toggle checked={s.reduceMotion} onChange={(v) => updateSettings({ reduceMotion: v })} label="Reduce motion" description="Turns off animations and transitions." />
        </Section>

        <Section title="AI privacy" description="Controls for the AI assistant. Relevant workspace content is processed by the LLM provider configured on the server.">
          <Toggle checked={s.aiEnabled} onChange={(v) => updateSettings({ aiEnabled: v })} label="Enable AI assistant" description="Notes, tasks and reminders work with AI turned off." />
          <Toggle checked={s.aiCloudConsent} onChange={(v) => updateSettings({ aiCloudConsent: v })} label="Allow the AI provider to process my workspace content" description="Required before the assistant answers. When off, nothing is ever sent to the provider." />
          <Toggle checked={s.aiMinimalContext} onChange={(v) => updateSettings({ aiMinimalContext: v })} label="Send minimal context only" description="Only the records retrieved for your question are shared with the provider, never your whole workspace." />
          <p className="text-xs text-muted">You can also exclude individual notes from AI from the note's “…” menu. Excluded notes: {ws.notes.filter((n) => n.aiExcluded).length}.</p>
        </Section>

        <Section title="Notifications" description="Browser permission is only used for the local demo notification.">
          <p className="text-sm">Browser permission: <strong>{notifPerm}</strong></p>
          <div className="flex gap-2">
            <Button disabled={notifPerm !== 'default'} onClick={async () => { const r = await Notification.requestPermission(); toast(`Permission: ${r}`) }}>Request permission</Button>
          </div>
          {push === 'unconfigured' || push === 'unsupported'
            ? <Banner tone="blush">Real push delivery (FCM), devices and background alarms are a later backend phase.</Banner>
            : <div className="flex flex-wrap items-center gap-2">
                <Button disabled={push === 'busy' || push === 'denied'} onClick={togglePush}>{push === 'on' ? 'Turn off background reminders' : 'Enable background reminders'}</Button>
                <span className="text-xs text-muted" role="status">{push === 'denied' ? 'Blocked in browser settings.' : push === 'on' ? 'On for this device.' : 'Off for this device.'}</span>
              </div>}
        </Section>

        <Section title="Export & import" description="Your data stays yours. Markdown for notes, JSON for full backups.">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <Field label="Selected note">{(id) => <Select id={id} value={exportId} onChange={(e) => setExportId(e.target.value)}>{ws.notes.filter((n) => !n.deletedAt).map((n) => <option key={n.id} value={n.id}>{n.title || 'Untitled'}</option>)}</Select>}</Field>
            <Button icon={<Download size={15} />} disabled={!selected} onClick={() => selected && download(`${safeName(selected.title)}.md`, noteToMarkdown(selected), 'text/markdown')}>Markdown</Button>
            <Button icon={<Download size={15} />} disabled={!selected} onClick={() => selected && download(`${safeName(selected.title)}.json`, JSON.stringify(selected, null, 2), 'application/json')}>JSON</Button>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button icon={<Download size={15} />} onClick={() => download('mindflow-workspace.md', workspaceToMarkdown(ws), 'text/markdown')}>Export workspace (Markdown)</Button>
            <Button icon={<Download size={15} />} onClick={() => download('mindflow-workspace.json', workspaceToJson(ws), 'application/json')}>Export workspace (JSON)</Button>
          </div>
          <div className="border-t border-line pt-3">
            <input ref={file} type="file" accept="application/json,.json" aria-label="Choose a MindFlow JSON export to import" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
            <Button icon={<Upload size={15} />} onClick={() => file.current?.click()}>Import workspace JSON…</Button>
            {imported && (
              <div className="mt-3" role="status">
                {imported.ok ? (
                  <div className="space-y-2">
                    <Banner tone="blue">“{importName}” is valid: {imported.summary}. Importing <strong>replaces</strong> everything currently in this workspace.</Banner>
                    <div className="flex gap-2"><Button variant="primary" onClick={() => setPending('import')}>Replace workspace…</Button><Button onClick={() => setImported(null)}>Discard</Button></div>
                  </div>
                ) : (
                  <Banner tone="red"><p className="font-medium">This file can't be imported.</p><ul className="ml-4 list-disc">{imported.errors.map((e) => <li key={e}>{e}</li>)}</ul></Banner>
                )}
              </div>
            )}
          </div>
        </Section>

        <Section title="Delete data" description="These actions cannot be undone.">
          <div className="flex flex-wrap gap-2">
            <Button disabled={trash.length === 0} onClick={() => setPending('trash')}>Empty trash ({trash.length})…</Button>
            <Button variant="danger" onClick={() => setPending('all')}>Delete all workspace data…</Button>
          </div>
        </Section>
      </div>

      <ConfirmDialog open={pending === 'import'} danger title="Replace workspace?" confirmLabel="Replace everything" message="All current notes, tasks, events and reminders will be replaced by the contents of the imported file. Export first if you want a backup." onCancel={() => setPending(null)} onConfirm={() => { if (imported?.ok) { importWorkspace(imported.state); toast('Workspace imported'); setImported(null) } setPending(null) }} />
      <ConfirmDialog open={pending === 'trash'} danger title="Delete trashed notes permanently?" confirmLabel={`Delete ${trash.length} note(s)`} message={<>{trash.length} note(s) will be removed for good. <strong>This cannot be undone.</strong></>} onCancel={() => setPending(null)} onConfirm={() => { deleteNotesPermanently(trash.map((n) => n.id)); setPending(null); toast('Trash emptied') }} />
      <ConfirmDialog open={pending === 'all'} danger title="Delete all workspace data?" confirmLabel="Delete everything" message={<>Every note, folder, task, event, reminder and notification will be permanently deleted from this browser. <strong>This cannot be undone.</strong></>} onCancel={() => setPending(null)} onConfirm={() => { deleteAllWorkspaceData(); setPending(null); toast('Workspace emptied') }} />
    </Page>
  )
}
