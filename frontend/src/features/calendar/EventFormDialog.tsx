import { useEffect, useMemo, useState } from 'react'
import { Dialog, ConfirmDialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Button'
import { Field, Input, Select, Textarea, Toggle } from '../../components/ui/Form'
import { DatePicker, TimePicker } from '../../components/ui/DateTime'
import { useWorkspace } from '../../data/hooks'
import { deleteEvent, saveEvent } from '../../data/repository'
import { allTimezones, todayIn, wallClock } from '../../data/time'
import type { CalendarEvent } from '../../data/types'

export function EventFormDialog({ open, onClose, event, defaultDate, defaultTime, onSaved }: { open: boolean; onClose: () => void; event?: CalendarEvent | null; defaultDate?: string; defaultTime?: string; onSaved?: (e: CalendarEvent) => void }) {
  const ws = useWorkspace()
  const tzs = useMemo(() => (open ? allTimezones() : []), [open])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [allDay, setAllDay] = useState(false)
  const [startDate, setStartDate] = useState('')
  const [startTime, setStartTime] = useState('09:00')
  const [endDate, setEndDate] = useState('')
  const [endTime, setEndTime] = useState('10:00')
  const [timezone, setTimezone] = useState(ws.profile.timezone)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    if (event) {
      setTitle(event.title); setDescription(event.description); setAllDay(event.allDay)
      setStartDate(event.startDate); setStartTime(event.startTime ?? '09:00'); setEndDate(event.endDate); setEndTime(event.endTime ?? '10:00'); setTimezone(event.timezone)
    } else {
      const tz = ws.profile.timezone
      const d = defaultDate ?? todayIn(tz)
      const nowT = wallClock(Date.now(), tz).time
      const h = Math.min(23, Number(nowT.slice(0, 2)) + 1)
      const st = defaultTime ?? `${String(h).padStart(2, '0')}:00`
      const eh = Math.min(23, Number(st.slice(0, 2)) + 1)
      setTitle(''); setDescription(''); setAllDay(false)
      setStartDate(d); setStartTime(st); setEndDate(d); setEndTime(`${String(eh).padStart(2, '0')}:${st.slice(3, 5)}`); setTimezone(tz)
    }
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event?.id, defaultDate, defaultTime])

  const submit = () => {
    if (!title.trim()) return setError('Give the event a title.')
    if (!startDate || !endDate) return setError('Choose start and end dates.')
    if (endDate < startDate || (!allDay && endDate === startDate && endTime <= startTime)) return setError('The event must end after it starts.')
    const saved = saveEvent({ id: event?.id, title: title.trim(), description, allDay, startDate, startTime: allDay ? null : startTime, endDate, endTime: allDay ? null : endTime, timezone })
    onSaved?.(saved)
    onClose()
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={event ? 'Edit event' : 'New event'}
        footer={
          <>
            {event && <Button variant="ghost" className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>Delete</Button>}
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={submit}>Save event</Button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
          <Field label="Title">{(id) => <Input id={id} data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Toggle checked={allDay} onChange={setAllDay} label="All-day" description="All-day events use dates only, with no time or zone shift." />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start date">{(id) => <DatePicker id={id} tz={timezone} clearable={false} value={startDate} onChange={(v) => { if (!v) return; setStartDate(v); if (endDate < v) setEndDate(v) }} />}</Field>
            {!allDay && <Field label="Start time">{(id) => <TimePicker id={id} tz={timezone} clearable={false} value={startTime} onChange={(v) => v && setStartTime(v)} />}</Field>}
            <Field label="End date">{(id) => <DatePicker id={id} tz={timezone} clearable={false} value={endDate} min={startDate} onChange={(v) => v && setEndDate(v)} />}</Field>
            {!allDay && <Field label="End time">{(id) => <TimePicker id={id} tz={timezone} clearable={false} value={endTime} onChange={(v) => v && setEndTime(v)} />}</Field>}
          </div>
          {!allDay && (
            <Field label="Time zone" hint="Shown in your profile time zone on the calendar.">
              {(id) => <Select id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)}>{(tzs.includes(timezone) ? tzs : [timezone, ...tzs]).map((z) => <option key={z}>{z}</option>)}</Select>}
            </Field>
          )}
          <Field label="Details">{(id) => <Textarea id={id} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </form>
      </Dialog>
      <ConfirmDialog open={confirmDelete} danger title="Delete this event?" confirmLabel="Delete event" message="The event and any reminders linked to it will be removed." onCancel={() => setConfirmDelete(false)} onConfirm={() => { if (event) deleteEvent(event.id); setConfirmDelete(false); onClose() }} />
    </>
  )
}
