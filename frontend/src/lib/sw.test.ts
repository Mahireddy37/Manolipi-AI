import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Runs public/sw.js against a fake service-worker scope to check push/click behaviour without a browser.
function load(windows: { visibilityState: string; focus?: () => Promise<void>; navigate?: (u: string) => Promise<void> }[]) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const opened: string[] = []
  const self = {
    location: { origin: 'https://app.example' },
    addEventListener: (t: string, h: (e: unknown) => void) => { handlers[t] = h },
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u) } },
    registration: { showNotification: async (title: string, opts: Record<string, unknown>) => { shown.push({ title, opts }) } },
  }
  new Function('self', readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8'))(self)
  const run = async (name: string, e: Record<string, unknown>) => {
    let p: Promise<unknown> = Promise.resolve()
    handlers[name]({ ...e, waitUntil: (x: Promise<unknown>) => { p = x } })
    await p
  }
  return { run, shown, opened }
}
const pushEvent = (d: unknown) => ({ data: { json: () => d } })

describe('service worker', () => {
  it('shows a notification with a same-origin url and a de-duplicating tag when no window is visible', async () => {
    const sw = load([{ visibilityState: 'hidden' }])
    await sw.run('push', pushEvent({ title: 'Pay rent', body: 'Reminder due', url: '/tasks/all?task=1', tag: 'occ-1' }))
    expect(sw.shown).toHaveLength(1)
    expect(sw.shown[0].title).toBe('Pay rent')
    expect(sw.shown[0].opts).toMatchObject({ tag: 'occ-1', data: { url: '/tasks/all?task=1' } })
  })
  it('does not notify twice when the app is open and visible', async () => {
    const sw = load([{ visibilityState: 'visible' }])
    await sw.run('push', pushEvent({ title: 'x' }))
    expect(sw.shown).toHaveLength(0)
  })
  it('rejects off-origin urls and survives malformed payloads', async () => {
    const sw = load([])
    await sw.run('push', pushEvent({ title: 'Evil', url: 'https://evil.example/phish' }))
    expect(sw.shown[0].opts).toMatchObject({ data: { url: '/reminders' } })
    await sw.run('push', { data: { json: () => { throw new Error('bad json') } } })
    expect(sw.shown[1].title).toBe('MindFlow reminder')
  })
  it('click focuses an open window and navigates, or opens a new one', async () => {
    const focus = vi.fn(async () => {}), navigate = vi.fn(async () => {})
    const a = load([{ visibilityState: 'hidden', focus, navigate }])
    await a.run('notificationclick', { notification: { close: () => {}, data: { url: '/reminders' } } })
    expect(focus).toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith('https://app.example/reminders')
    const b = load([])
    await b.run('notificationclick', { notification: { close: () => {}, data: { url: '/notes/1' } } })
    expect(b.opened).toEqual(['https://app.example/notes/1'])
  })
})
