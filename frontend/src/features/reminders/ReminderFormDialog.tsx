import { useEffect, useMemo, useState } from 'react'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Button'
import { Trash2 } from 'lucide-react'
import { Field, Input, Select, Toggle } from '../../components/ui/Form'
import { DatePicker, TimePicker } from '../../components/ui/DateTime'
import { Banner } from '../../components/ui/Display'
import { useWorkspace } from '../../data/hooks'
import { defaultReminderLocal, deleteReminder, saveReminder } from '../../data/repository'
import { REPEAT_LABEL } from '../../data/schedule'
import { allTimezones } from '../../data/time'
import type { Channel, Reminder, RepeatRule } from '../../data/types'

export interface ReminderDraft {
  id?: string
  title?: string
  taskId?: string | null
  noteId?: string | null
  eventId?: string | null
  scheduleLocal?: string
  timezone?: string
  repeat?: RepeatRule
  channel?: Channel
  enabled?: boolean
}

export function ReminderFormDialog({ open, onClose, initial, onSaved }: { open: boolean; onClose: () => void; initial?: ReminderDraft; onSaved?: (r: Reminder) => void }) {
  const ws = useWorkspace()
  const tzs = useMemo(() => allTimezones(), [])
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('09:00')
  const [timezone, setTimezone] = useState(ws.profile.timezone)
  const [repeat, setRepeat] = useState<RepeatRule>('none')
  const [channel, setChannel] = useState<Channel>('in_app')
  const [enabled, setEnabled] = useState(true)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    const tz = initial?.timezone ?? ws.profile.timezone
    const local = initial?.scheduleLocal ?? defaultReminderLocal(tz, 60)
    setTitle(initial?.title ?? '')
    setDate(local.slice(0, 10))
    setTime(local.slice(11, 16))
    setTimezone(tz)
    setRepeat(initial?.repeat ?? 'none')
    setChannel(initial?.channel ?? 'in_app')
    setEnabled(initial?.enabled ?? true)
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial])

  const linkedTask = initial?.taskId ? ws.tasks.find((t) => t.id === initial.taskId) : null

  const submit = () => {
    if (!title.trim()) return setError('Give the reminder a label.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return setError('Choose a valid date and time.')
    const r = saveReminder({
      id: initial?.id, title: title.trim(), taskId: initial?.taskId ?? null, noteId: initial?.noteId ?? null, eventId: initial?.eventId ?? null,
      scheduleLocal: `${date}T${time}`, timezone, repeat, channel, enabled,
    })
    onSaved?.(r)
    onClose()
  }

  return (
    <>
    <Dialog
      open={open}
      onClose={onClose}
      title={initial?.id ? 'Edit reminder' : 'New reminder'}
      description="Reminders are saved as schedule rules. Delivery here is simulated while the app is open."
      footer={
        <>
          {initial?.id && <Button variant="ghost" className="mr-auto text-danger" icon={<Trash2 size={15} />} onClick={() => setConfirmDelete(true)}>Delete</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>Save reminder</Button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {linkedTask && <Banner tone="blue">Linked to task: <strong>{linkedTask.title}</strong>. Completing the task pauses this reminder.</Banner>}
        <Field label="Label">{(id) => <Input id={id} data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">{(id) => <DatePicker id={id} tz={timezone} clearable={false} value={date} onChange={(v) => v && setDate(v)} />}</Field>
          <Field label="Time">{(id) => <TimePicker id={id} tz={timezone} clearable={false} value={time} onChange={(v) => v && setTime(v)} />}</Field>
        </div>
        <Field label="Time zone">
          {(id) => (
            <Select id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {(tzs.includes(timezone) ? tzs : [timezone, ...tzs]).map((z) => <option key={z}>{z}</option>)}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Repeat">
            {(id) => (
              <Select id={id} value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatRule)}>
                {(Object.keys(REPEAT_LABEL) as RepeatRule[]).map((k) => <option key={k} value={k}>{REPEAT_LABEL[k]}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Channel">
            {(id) => (
              <Select id={id} value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                <option value="in_app">In-app inbox (simulated)</option>
                <option value="browser_demo">Browser notification (demo, app must be open)</option>
              </Select>
            )}
          </Field>
        </div>
        <Toggle checked={enabled} onChange={setEnabled} label="Enabled" />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </form>
    </Dialog>
    <ConfirmDialog open={confirmDelete} danger title="Delete reminder?" confirmLabel="Delete" message={`“${initial?.title ?? 'This reminder'}” will be removed.`} onCancel={() => setConfirmDelete(false)} onConfirm={() => { if (initial?.id) deleteReminder(initial.id); setConfirmDelete(false); onClose() }} />
    </>
  )
}
