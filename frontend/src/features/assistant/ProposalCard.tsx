import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Pencil, X } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Display'
import { Field, Input, Select } from '../../components/ui/Form'
import { DatePicker, TimePicker } from '../../components/ui/DateTime'
import { useToast } from '../../components/ui/Toast'
import { adoptCreatedRecord } from '../../data/repository'
import { getState } from '../../data/store'
import { taskLink } from '../../data/selectors'
import { REPEAT_LABEL } from '../../data/schedule'
import { formatDate, formatTime } from '../../data/time'
import type { Priority, RepeatRule } from '../../data/types'
import { toDbId, toLocalId } from '../../lib/dbIds'
import { withSyncLock } from '../../lib/workspaceSync'
import { api, ApiError, type ProposalDto } from './api'

/**
 * A proposal is only data until the user presses the confirm button. Edit changes the proposal, Cancel discards it,
 * Confirm asks the backend to create exactly one task/reminder through the existing confirm_ai_proposal function.
 */
export function ProposalCard({ p, onChange }: { p: ProposalDto; onChange: (p: ProposalDto) => void }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [draft, setDraft] = useState({ title: p.title, date: p.date ?? '', time: p.time ?? '', repeat: p.repeat, priority: p.priority })
  const pending = p.status === 'pending'
  const isTask = p.intent === 'create_task'
  const canConfirm = pending && !p.needsMeridiem && !!p.title.trim() && (isTask || (!!p.date && !!p.time))

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr('')
    try { await fn() } catch (e) { setErr(e instanceof ApiError ? e.message : 'Something went wrong. Try again.') } finally { setBusy(false) }
  }

  const save = () => run(async () => {
    const patch: Record<string, unknown> = {}
    if (draft.title !== p.title) patch.title = draft.title
    if (draft.date !== (p.date ?? '')) patch.date = draft.date || null
    if (draft.time !== (p.time ?? '')) patch.time = draft.time || null
    if (!isTask && draft.repeat !== p.repeat) patch.repeat = draft.repeat
    if (isTask && draft.priority !== p.priority) patch.priority = draft.priority
    if (Object.keys(patch).length) onChange(await api.editProposal(p.id, patch))
    setEditing(false)
  })

  const meridiem = (v: 'am' | 'pm') => run(async () => { onChange(await api.editProposal(p.id, { meridiem: v })) })
  const cancel = () => run(async () => { onChange(await api.cancelProposal(p.id)) })
  const confirm = () => run(async () => {
    // Locked against the workspace sync so the new row is never mistaken for a deleted one.
    const res = await withSyncLock(async () => {
      const r = await api.confirmProposal(p.id)
      const known = new Set(getState().notes.map((n) => n.id))
      adoptCreatedRecord(r.kind, r.entity, (dbId) => { const l = toLocalId(dbId); return known.has(l) ? l : null })
      return r
    })
    onChange(res.proposal)
    toast(res.kind === 'task' ? 'Task created' : 'Reminder created')
  })

  const openCreated = () => {
    const id = p.createdTaskId ?? p.createdReminderId
    if (!id) return
    void toDbId(id) // keep the id map warm
    navigate(isTask ? taskLink(toLocalId(id)) : `/reminders?focus=${toLocalId(id)}`)
  }

  return (
    <div className={`rounded-xl border p-3 text-sm ${pending ? 'border-line-strong bg-surface' : 'border-line bg-surface2 opacity-90'}`} role="group" aria-label={`Proposed ${isTask ? 'task' : 'reminder'}: ${p.title}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium">{isTask ? 'Proposed task' : p.repeat !== 'none' ? 'Proposed recurring reminder' : 'Proposed reminder'}</span>
        <Badge tone={p.status === 'confirmed' ? 'green' : p.status === 'cancelled' ? 'neutral' : 'amber'}>{p.status === 'pending' ? 'Needs your confirmation' : p.status === 'confirmed' ? 'Created' : 'Cancelled'}</Badge>
      </div>

      {pending && editing ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Title">{(id) => <Input id={id} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</Field></div>
          <Field label={isTask ? 'Due date (optional)' : 'Date'}>{(id) => <DatePicker id={id} tz={p.timezone} value={draft.date} onChange={(v) => setDraft({ ...draft, date: v })} />}</Field>
          <Field label="Time">{(id) => <TimePicker id={id} tz={p.timezone} value={draft.time} onChange={(v) => setDraft({ ...draft, time: v })} />}</Field>
          {isTask ? (
            <Field label="Priority">{(id) => <Select id={id} value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></Select>}</Field>
          ) : (
            <Field label="Repeat">{(id) => <Select id={id} value={draft.repeat} onChange={(e) => setDraft({ ...draft, repeat: e.target.value as RepeatRule })}>{(Object.keys(REPEAT_LABEL) as RepeatRule[]).map((k) => <option key={k} value={k}>{REPEAT_LABEL[k]}</option>)}</Select>}</Field>
          )}
          <p className="self-end text-xs text-muted">Time zone: {p.timezone}</p>
        </div>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted">Title</dt><dd className="font-medium">{p.title}</dd>
          <dt className="text-muted">{isTask ? 'Due' : 'When'}</dt><dd>{p.date ? `${formatDate(p.date)}${p.time ? ` · ${formatTime(p.time)}` : ''}` : <span className="text-muted">{isTask ? 'No due date' : 'Not set — edit to add a date and time'}</span>}</dd>
          {!isTask && <><dt className="text-muted">Repeat</dt><dd>{REPEAT_LABEL[p.repeat as RepeatRule]}</dd></>}
          {isTask && <><dt className="text-muted">Priority</dt><dd className="capitalize">{p.priority}</dd></>}
          <dt className="text-muted">Time zone</dt><dd>{p.timezone}</dd>
        </dl>
      )}

      {pending && p.needsMeridiem && (
        <div role="alert" className="mt-2 rounded-lg border border-line bg-warning-soft px-3 py-2">
          <p className="mb-1.5">The time is ambiguous — is it AM or PM?</p>
          <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => meridiem('am')}>AM</Button><Button size="sm" disabled={busy} onClick={() => meridiem('pm')}>PM</Button></div>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-danger">{err}</p>}

      {pending && (
        <div className="mt-3 flex flex-wrap gap-2">
          {editing ? (
            <>
              <Button variant="primary" size="sm" disabled={busy || !draft.title.trim()} onClick={save}>Save changes</Button>
              <Button size="sm" disabled={busy} onClick={() => { setEditing(false); setDraft({ title: p.title, date: p.date ?? '', time: p.time ?? '', repeat: p.repeat, priority: p.priority }) }}>Back</Button>
            </>
          ) : (
            <>
              <Button variant="primary" size="sm" icon={<Check size={14} />} disabled={busy || !canConfirm} onClick={confirm}>Confirm</Button>
              <Button size="sm" icon={<Pencil size={14} />} disabled={busy} onClick={() => setEditing(true)}>Edit</Button>
              <Button size="sm" icon={<X size={14} />} disabled={busy} onClick={cancel}>Cancel</Button>
            </>
          )}
        </div>
      )}
      {p.status === 'cancelled' && <p className="mt-2 text-muted">Cancelled — nothing was created.</p>}
      {p.status === 'confirmed' && (p.createdTaskId || p.createdReminderId) && (
        <div className="mt-2"><button type="button" className="cursor-pointer text-sm font-medium text-primary hover:underline" onClick={openCreated}>Open {isTask ? 'task' : 'reminder'}</button></div>
      )}
    </div>
  )
}
