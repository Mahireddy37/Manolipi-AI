import { describe, expect, it } from 'vitest'
import { formatDate, formatTime, parseIso, parseTimeText, tzLabel } from './DateTime'

describe('date and time formatting', () => {
  it('formats dates as DD-MM-YYYY and rejects impossible dates', () => {
    expect(formatDate('2026-12-07')).toBe('07-12-2026')
    expect(formatDate('')).toBe('')
    expect(parseIso('2026-02-30')).toBeNull()
  })
  it('formats 24-hour values as 12-hour with AM/PM', () => {
    expect(formatTime('15:30')).toBe('03:30 PM')
    expect(formatTime('00:05')).toBe('12:05 AM')
    expect(formatTime('12:00')).toBe('12:00 PM')
    expect(formatTime('')).toBe('')
  })
  it('parses typed times and rejects invalid or incomplete ones', () => {
    expect(parseTimeText('3:30 pm')).toBe('15:30')
    expect(parseTimeText('03:30PM')).toBe('15:30')
    expect(parseTimeText('12 am')).toBe('00:00')
    expect(parseTimeText('12:15 pm')).toBe('12:15')
    expect(parseTimeText('1530')).toBe('15:30')
    expect(parseTimeText('15:30')).toBe('15:30')
    for (const bad of ['', 'abc', '13:00 pm', '0 am', '12:75', '25:00', '3:', '3:3 pm']) expect(parseTimeText(bad), bad).toBeNull()
  })
  it('labels Indian time as IST (Asia/Kolkata)', () => {
    expect(tzLabel('Asia/Kolkata')).toBe('IST (Asia/Kolkata)')
    expect(tzLabel('Europe/London')).toMatch(/\(Europe\/London\)$/)
  })
})
