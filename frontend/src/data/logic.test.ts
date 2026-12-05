import { describe, expect, it } from 'vitest'
import { computeNextFire, nextOccurrenceMs, occurrencesInRange } from './schedule'
import { addDays, addMonthsClamped, wallClock, zonedToMs } from './time'
import { docFromLines, blocksOf, plainTextOf, docToMarkdown } from './editorDoc'
import { isUuid, setIdScope, toDbId, toLocalId } from '../lib/dbIds'
import { validateImport } from './exporters'

describe('time zones', () => {
  it('converts wall-clock time in a zone to UTC', () => {
    expect(new Date(zonedToMs('2026-12-04', '10:00', 'Asia/Kolkata')).toISOString()).toBe('2026-12-04T04:30:00.000Z')
    expect(wallClock(Date.parse('2026-12-04T04:30:00Z'), 'Asia/Kolkata')).toEqual({ date: '2026-12-04', time: '10:00' })
  })
  it('clamps month-end recurrence', () => {
    expect(addMonthsClamped('2026-01-31', 1, 31)).toBe('2026-02-28')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('reminder recurrence', () => {
  const r = { scheduleLocal: '2026-12-04T09:30', timezone: 'Asia/Kolkata', repeat: 'weekdays' as const }
  it('skips weekends for weekday rules', () => {
    // 2026-12-04 is a Friday; next after Friday 09:30 IST is Monday 2026-12-07
    const after = Date.parse('2026-12-04T04:30:00Z')
    const next = nextOccurrenceMs(r, after, false)!
    expect(wallClock(next, 'Asia/Kolkata').date).toBe('2026-12-07')
  })
  it('lists occurrences in a range without duplicates', () => {
    const list = occurrencesInRange(r, Date.parse('2026-12-04T00:00:00Z'), Date.parse('2026-12-12T00:00:00Z'))
    expect(list.length).toBe(6) // Fri, Mon-Fri
    expect(new Set(list).size).toBe(list.length)
  })
  it('one-time reminders stop after firing', () => {
    expect(computeNextFire({ scheduleLocal: '2026-12-04T09:30', timezone: 'UTC', repeat: 'none', firedOnce: true }, 0)).toBeNull()
  })
})

describe('editor documents', () => {
  const doc = docFromLines(['# Title', 'Body text', '[ ] Do the thing', '[x] Done thing'], 't')
  it('keeps stable block ids and derives text', () => {
    expect(blocksOf(doc).some((b) => b.type === 'taskItem' && b.text === 'Do the thing')).toBe(true)
    expect(plainTextOf(doc)).toContain('Do the thing')
  })
  it('exports Markdown checklists', () => {
    const md = docToMarkdown('Title', doc)
    expect(md).toContain('- [ ] Do the thing')
    expect(md).toContain('- [x] Done thing')
  })
})

describe('database id mapping', () => {
  it('keeps real UUIDs and maps legacy ids deterministically to UUIDs', async () => {
    const u = crypto.randomUUID()
    expect(await toDbId(u)).toBe(u)
    setIdScope('ws-1')
    const a = await toDbId('note-welcome')
    setIdScope('ws-2')
    expect(await toDbId('note-welcome')).not.toBe(a)
    setIdScope('ws-1')
    expect(isUuid(a)).toBe(true)
    expect(a).toBe(await toDbId('note-welcome'))
    expect(a).not.toBe(await toDbId('note-sprint'))
    expect(toLocalId(a)).toBe('note-welcome')
    expect(a[14]).toBe('5')
  })
})

describe('import validation', () => {
  it('rejects non-JSON and wrong shapes', () => {
    expect(validateImport('nope').ok).toBe(false)
    expect(validateImport('{"version":1}').ok).toBe(false)
  })
})
