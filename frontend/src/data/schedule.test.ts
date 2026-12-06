import { describe, expect, it } from 'vitest'
import { nextOccurrenceMs, occurrencesInRange } from './schedule'
import { addDays, addMonthsClamped, weekday, zonedToMs } from './time'
import type { RepeatRule } from './types'

// Independent brute-force reference: walks every occurrence from the first one (the slow, obviously-correct way).
function refNth(start: string, repeat: RepeatRule, n: number): string {
  if (repeat === 'daily') return addDays(start, n)
  if (repeat === 'weekly') return addDays(start, 7 * n)
  if (repeat === 'monthly') return addMonthsClamped(start, n, Number(start.split('-')[2]))
  let d = start
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1)
  for (let left = n; left > 0; ) { d = addDays(d, 1); if (weekday(d) !== 0 && weekday(d) !== 6) left-- }
  return d
}
const refNext = (date: string, time: string, tz: string, repeat: RepeatRule, after: number) => {
  for (let n = 0; n < 800; n++) { const ms = zonedToMs(refNth(date, repeat, n), time, tz); if (ms > after) return ms }
  return null
}

describe('recurrence maths', () => {
  const starts = ['2026-01-05', '2026-01-10', '2026-01-11', '2026-01-31', '2025-12-31', '2025-08-31']
  const nows = [Date.UTC(2026, 0, 1), Date.UTC(2026, 5, 15, 12), Date.UTC(2026, 11, 6, 23, 30)]
  it('matches the brute-force reference for every rule, start date, time zone and clock', () => {
    for (const repeat of ['daily', 'weekdays', 'weekly', 'monthly'] as const)
      for (const tz of ['UTC', 'Asia/Kolkata', 'Pacific/Auckland'])
        for (const start of starts)
          for (const now of nows) {
            const got = nextOccurrenceMs({ scheduleLocal: `${start}T09:30`, timezone: tz, repeat }, now)
            expect(got, `${repeat} ${tz} ${start} @${now}`).toBe(refNext(start, '09:30', tz, repeat, now))
          }
  }, 60_000) // the reference implementation is deliberately slow
  it('a reminder created years ago resolves instantly (no scan from the first occurrence)', () => {
    const t0 = performance.now()
    for (const repeat of ['daily', 'weekdays', 'weekly', 'monthly'] as const) {
      const ms = nextOccurrenceMs({ scheduleLocal: '2015-03-02T08:00', timezone: 'Asia/Kolkata', repeat }, Date.UTC(2026, 11, 6))
      expect(ms).toBeGreaterThan(Date.UTC(2026, 11, 6))
    }
    expect(performance.now() - t0).toBeLessThan(500)
  })
  it('weekday reminders never land on a weekend', () => {
    const list = occurrencesInRange({ scheduleLocal: '2026-01-02T09:00', timezone: 'UTC', repeat: 'weekdays' }, Date.UTC(2026, 0, 1), Date.UTC(2026, 2, 1))
    expect(list.length).toBeGreaterThan(30)
    for (const ms of list) expect([0, 6]).not.toContain(new Date(ms).getUTCDay())
  })
  it('range queries return the same occurrences as the reference', () => {
    const from = Date.UTC(2026, 11, 1), to = Date.UTC(2027, 0, 15)
    for (const repeat of ['daily', 'weekdays', 'weekly', 'monthly'] as const) {
      const got = occurrencesInRange({ scheduleLocal: '2025-01-31T07:00', timezone: 'UTC', repeat }, from, to)
      const want: number[] = []
      for (let n = 0; n < 800; n++) { const ms = zonedToMs(refNth('2025-01-31', repeat, n), '07:00', 'UTC'); if (ms >= to) break; if (ms >= from) want.push(ms) }
      expect(got).toEqual(want)
    }
  })
})
