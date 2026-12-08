import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Runs public/sw.js against a fake service-worker scope to check push/click behaviour without a browser.
function load(windows: { visibilityState: string; focus?: () => Promise<void>; navigate?: (u: string) => Promise<void> }[]) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const opened: string[] = []
  const fetched: { url: string; init: RequestInit }[] = []
  const self = {
    location: { origin: 'https://app.example' },
    addEventListener: (t: string, h: (e: unknown) => void) => { handlers[t] = h },
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u) } },
    registration: { showNotification: async (title: string, opts: Record<string, unknown>) => { shown.push({ title, opts }) } },
  }
  const fakeFetch = async (url: string, init: RequestInit) => { fetched.push({ url, init }); return new Response(null, { status: 204 }) }
  new Function('self', 'fetch', readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8'))(self, fakeFetch)
  const run = async (name: string, e: Record<string, unknown>) => {
    let p: Promise<unknown> = Promise.resolve()
    handlers[name]({ ...e, waitUntil: (x: Promise<unknown>) => { p = x } })
    await p
  }
  return { run, shown, opened, fetched }
}
const pushEvent = (d: unknown) => ({ data: { json: () => d } })

describe('service worker', () => {
  const receipt = { url: 'https://abc.supabase.co/rest/v1/rpc/record_push_receipt', key: 'anon', token: 'tok-1' }
  it('reports a "shown" receipt after displaying the notification', async () => {
    const sw = load([{ visibilityState: 'hidden' }])
    await sw.run('push', pushEvent({ title: 'Pay rent', receipt }))
    expect(sw.shown).toHaveLength(1)
    expect(sw.fetched).toHaveLength(1)
    expect(sw.fetched[0].url).toBe(receipt.url)
    expect(JSON.parse(String(sw.fetched[0].init.body))).toEqual({ p_token: 'tok-1', p_kind: 'shown' })
  })
  it('reports "app_open" (not "shown") when the visible app handles it instead', async () => {
    const sw = load([{ visibilityState: 'visible' }])
    await sw.run('push', pushEvent({ title: 'x', receipt }))
    expect(JSON.parse(String(sw.fetched[0].init.body)).p_kind).toBe('app_open')
  })
  it('never sends a receipt anywhere but a Supabase receipt endpoint', async () => {
    for (const url of ['https://evil.example/rest/v1/rpc/record_push_receipt', 'http://abc.supabase.co/rest/v1/rpc/record_push_receipt', 'https://abc.supabase.co/rest/v1/notes', 'nonsense']) {
      const sw = load([{ visibilityState: 'hidden' }])
      await sw.run('push', pushEvent({ title: 'x', receipt: { ...receipt, url } }))
      expect(sw.shown).toHaveLength(1)
      expect(sw.fetched).toHaveLength(0)
    }
  })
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
    expect(sw.shown[1].title).toBe('Manolipi reminder')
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
