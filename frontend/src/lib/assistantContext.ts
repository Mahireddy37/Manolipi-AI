// Remembers where the user was in the app before opening the assistant (page, open note/folder/task, calendar view,
// filters) and the last text they selected. The backend re-validates all of it; none of it grants access to anything.
export interface PageContext {
  path: string
  noteId?: string
  folderId?: string
  taskId?: string
  calendarView?: 'month' | 'week' | 'day'
  calendarDate?: string
  filters?: string
}

let page: PageContext | null = null
let selection: { text: string; at: number } | null = null

export function trackLocation(pathname: string, search: string): void {
  if (pathname.startsWith('/assistant') || pathname.startsWith('/login') || pathname.startsWith('/register')) return
  const q = new URLSearchParams(search)
  const ctx: PageContext = { path: pathname }
  let m: RegExpExecArray | null
  if ((m = /^\/notes\/([^/]+)$/.exec(pathname))) ctx.noteId = m[1]
  if (pathname === '/notes') {
    if (q.get('folder')) ctx.folderId = q.get('folder')!
    const f = [q.get('view') && `view=${q.get('view')}`, q.get('tag') && `tag=${q.get('tag')}`, q.get('q') && `search=${q.get('q')}`].filter(Boolean).join(', ')
    if (f) ctx.filters = f
  }
  if ((m = /^\/tasks\/([^/]+)$/.exec(pathname))) {
    ctx.filters = `tasks view=${m[1]}`
    if (q.get('task')) ctx.taskId = q.get('task')!
  }
  if (pathname === '/calendar') {
    const v = q.get('view')
    ctx.calendarView = v === 'week' || v === 'day' ? v : 'month'
    if (q.get('date')) ctx.calendarDate = q.get('date')!
  }
  if (pathname === '/search' && q.get('q')) ctx.filters = `search=${q.get('q')}`
  page = ctx
}

export const getPageContext = () => page

if (typeof document !== 'undefined') {
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!text) return
    const el = (sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement) ?? null
    if (el?.closest('[data-assistant-ui]')) return // never treat the assistant's own text as "selected workspace text"
    selection = { text: text.slice(0, 1500), at: Date.now() }
  })
}

/** Text selected elsewhere in the app within the last few minutes (null otherwise). */
export function getRecentSelection(maxAgeMs = 180_000): string | null {
  return selection && Date.now() - selection.at < maxAgeMs ? selection.text : null
}
export const clearRecentSelection = () => {
  selection = null
}
