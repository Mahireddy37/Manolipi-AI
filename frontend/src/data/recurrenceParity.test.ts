import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nextOccurrenceMs } from './schedule'
import type { RepeatRule } from './types'

// Same fixture the backend worker checks (backend/tests/fixtures/recurrence.json): the browser and the background
// worker must agree on every next-fire instant, or a reminder could fire twice or be skipped.
const cases = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/tests/fixtures/recurrence.json'), 'utf8')) as {
  scheduleLocal: string; timezone: string; repeat: RepeatRule; after: string; expected: string | null
}[]

describe('recurrence parity with the backend worker', () => {
  it('matches every fixture case', () => {
    expect(cases.length).toBeGreaterThanOrEqual(500)
    for (const c of cases) {
      const got = nextOccurrenceMs({ scheduleLocal: c.scheduleLocal, timezone: c.timezone, repeat: c.repeat }, Date.parse(c.after))
      expect(got === null ? null : new Date(got).toISOString(), JSON.stringify(c)).toBe(c.expected)
    }
  }, 60_000)
})
