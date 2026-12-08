// Retrieval for RAG. Intent is detected deterministically; every lookup is one of the fixed, parameterised queries in
// db.js, scoped to the caller's workspace. Only the records needed for the question are returned, within a size budget.
import { HttpError } from './auth.js'
import { addDays, clockIn, iso, startOfDayMs, todayIn, weekdayIn } from './time.js'
import { clean, oneLine } from './sanitize.js'
import { pickGuide } from './knowledge.js'
import { suggestSlots } from './slots.js'
import { correctWord, editDistance, pickBlocks, rankItems, scoreRecord, vocabularyOf } from './semantic.js'

const STOP = new Set(('a an the and or of to in on at is are was were be do does did what which who how when where why my me i you it this that for with about from by as can could should ' +
  'would tell show give any there their our your have has had not no please note notes task tasks find summarize summary list all get make create need want know see look ' +
  'today tomorrow week month day daily weekly monthly pending overdue due soon upcoming discuss discussed compare between across over under into than then them they what\'s ' +
  'workspace manolipi minflow mindflow information info details detail related regarding using use also just some more most much many very ' +
  'next nearest upcoming coming festival festivals holiday holidays public gazetted yesterday report prepare plan schedule').split(' '))

export function keywords(q) {
  return [...new Set(String(q).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)))].slice(0, 6)
}

export function detectIntent(q) {
  const t = q.toLowerCase()
  const has = (re) => re.test(t)
  const period = has(/\bmonth(ly)?\b/) ? 'month' : has(/\bweek(ly)?\b|\bnext 7\b|\b7 days\b/) ? 'week' : has(/\btomorrow\b/) ? 'tomorrow' : has(/\btoday\b|\bdaily\b|\bmy day\b|\btonight\b/) ? 'day' : null
  const report = has(/\breport\b|week in review|summary of my week|weekly summary/)
  const yesterday = has(/\byesterday\b/)
  const productivity = report || has(/productiv|completion|completed|accomplish|finished|progress|how (many|much).*(done|complete)|what did i (do|finish|complete)/)
  const schedule = has(/schedule|agenda|plan (my|the) (day|week)|time[- ]?block|daily plan|what('s| is) (on|next)/)
  return {
    yesterday,
    report,
    slots: has(/free (time|slot|window)|find (a |me )?(time|slot)|when (can|should|could) i (do|work|schedule|finish|fit|start)|suggest.{0,20}(time|slot)|best time|fit .{0,25}(in|into) my (day|week|schedule)|time.?block|available (time|slot)|am i free|plan my (day|week|schedule)|schedule my (tasks|work)|pending tasks.{0,30}(schedule|plan)|(schedule|plan).{0,30}pending tasks/),
    help: has(/how (do|can|to|would|should) (i|we|you)|how to\b|where (do|can|is|are) (i|the)|what (features|can you do|can manolipi|is manolipi|does manolipi|can mindflow|is mindflow|does mindflow)|which features|features (are )?available|\bfeatures\b|user guide|tutorial|walk me through|explain (how|the) /),
    conflicts: has(/conflict|overlap|clash|double.?book|am i free|free (time|slot)|available (time|slot)|busy/),
    notesWindow: has(/notes?\b.{0,30}\b(this|last|past) (week|month)|notes? (from|of|in|on|since) (today|yesterday)|recent(ly)? (notes?|edited|updated)|latest notes?|new notes?/),
    publicOnly: has(/public holiday|gazetted|national holiday|bank holiday|day off|off day/),
    nextWeek: has(/\bnext week\b/),
    period: period ?? (report ? 'week' : null),
    periodRaw: period,
    overdue: has(/overdue|past due|\blate\b|behind/),
    deadlines: has(/deadline|upcoming|due (soon|this|next|by)|coming up|what('s| is) due|\bdue\b/),
    productivity,
    schedule,
    calendar: has(/calendar|event|meeting|appointment|schedule|agenda/),
    reminders: has(/remind|remainder|alarm|recurring|repeat/), // "remainders" is a common misspelling of reminders
    holidays: has(/festival|holiday|gazetted|diwali|deepavali|\bholi\b|\beid\b|ramzan|christmas|dussehra|navratri|pongal|ugadi|onam|sankranti|ganesh|durga puja|raksha bandhan|janmashtami|mahashivratri/),
    tasks: has(/\btasks?\b|todo|to-do|checklist|pending|open items|backlog|priorit/),
    history: has(/earlier|previous|last time|before\b|discuss|conversation|talked|we said|you said|chat history|our chat/),
    structure: has(/folder|\btags?\b|organi[sz]e|categor|group|clean up|sort/),
    summarize: has(/summar|overview|key points|recap|tl;?dr/),
    compare: has(/compare|difference|versus|\bvs\.?\b|contrast/),
    proposeWrite: has(/remind me|add (a )?task|create (a )?(task|reminder)|set (a )?reminder|schedule (a|an)\b|\btodo:|\btask:/),
  }
}

/** Which part of the workspace each lookup reads. Used to report failed lookups instead of silently treating them as "nothing found". */
const MODULE_OF = {
  searchNotes: 'notes', recentNotes: 'notes', noteBlocks: 'notes', notesSince: 'notes', noteList: 'notes', folders: 'notes', tagsForNotes: 'notes',
  tasksOpen: 'tasks', tasksOverdue: 'tasks', tasksDueBetween: 'tasks', tasksCompletedSince: 'tasks', tasksCreatedSince: 'tasks', tasksSearch: 'tasks',
  eventsBetween: 'calendar events', eventsSearch: 'calendar events',
  holidaysBetween: 'holidays and festivals', holidaysSearch: 'holidays and festivals',
  reminders: 'reminders', remindersSearch: 'reminders',
  searchMessages: 'earlier chats',
}
const KIND_OF = { notes: 'note', tasks: 'task', 'calendar events': 'event', reminders: 'reminder', 'holidays and festivals': 'holiday', 'earlier chats': 'chat' }

/**
 * Wraps the database so every lookup is tracked. A lookup that errors is recorded as FAILED and yields no rows, so the caller can tell
 * "searched and found nothing" from "could not search". An expired session is never swallowed: it must reach the user as such.
 */
function trackLookups(raw) {
  const queried = new Set(), failed = new Set()
  const db = new Proxy(raw, {
    get(target, name) {
      const fn = target[name]
      const mod = MODULE_OF[name]
      if (typeof fn !== 'function' || !mod) return typeof fn === 'function' ? fn.bind(target) : fn
      return async (...args) => {
        queried.add(mod)
        try { return await fn.apply(target, args) } catch (e) {
          if (e instanceof HttpError && e.code === 'unauthenticated') throw e
          failed.add(mod)
          return name === 'tagsForNotes' ? {} : []
        }
      }
    },
  })
  return { db, queried, failed }
}

const mdTime = (d, t) => (d ? `${d}${t ? ` ${String(t).slice(0, 5)}` : ''}` : 'no date')

class Builder {
  constructor(budget) {
    this.budget = budget
    this.used = 0
    this.lines = []
    this.sources = []
    this.n = { S: 0, T: 0, E: 0, R: 0, C: 0, U: 0, D: 0, H: 0, K: 0 }
    this.seen = new Set()
  }
  /** Adds a record. Returns its ref, or null when it would blow the budget or is a duplicate. */
  add(prefix, key, kind, header, body, meta) {
    const dedupe = `${kind}:${key}`
    if (key && this.seen.has(dedupe)) return this.sources.find((s) => s.kind === kind && s.key === key)?.ref ?? null
    const text = `${header}${body ? `\n  ${body.replace(/\n/g, '\n  ')}` : ''}`
    if (this.used + text.length > this.budget) return null
    const ref = `${prefix}${++this.n[prefix]}`
    this.used += text.length + ref.length + 4
    this.lines.push(`[${ref}] ${text}`)
    this.sources.push({ ref, kind, key, ...meta })
    if (key) this.seen.add(dedupe)
    return ref
  }
  section(title) { if (this.lines.length && !this.lines.at(-1).startsWith('##')) this.lines.push(''); this.lines.push(`## ${title}`) }
}

const taskLine = (t, nowMs) => {
  const overdue = t.status !== 'completed' && t.due_at && Date.parse(t.due_at) < nowMs
  return `TASK "${oneLine(t.title, 120)}" | status: ${t.status}${overdue ? ' (OVERDUE)' : ''} | priority: ${t.priority} | due: ${mdTime(t.due_date, t.due_time)}${t.due_date ? ` ${t.timezone}` : ''}${t.completed_at ? ` | completed: ${t.completed_at.slice(0, 10)}` : ''}`
}

/**
 * @returns {{ text: string, sources: object[], facts: string[], notes: string[], intent: object }}
 */
export async function retrieve({ db: rawDb, ctx, question, scope, uiContext, conversationId, understood = null, nowMs = Date.now(), budget = 14000 }) {
  const ws = ctx.workspaceId
  const tz = ctx.timezone
  const { db, queried, failed } = trackLookups(rawDb)
  // Semantic query understanding: the rewritten (standalone, spell-corrected) question plus synonyms from the LLM, and spelling
  // correction against the user's own titles. Asked/corrected terms weigh more than synonyms when ranking.
  const standalone = understood?.standalone ?? ''
  const rewritten = standalone && standalone.toLowerCase() !== String(question).toLowerCase()
  const intent = detectIntent(rewritten ? `${question} ${standalone}` : question)
  const asked = [...new Set([...keywords(question), ...keywords(standalone)])]
  const titles = await db.vocabulary?.(ws)?.catch(() => null) // null when the lookup failed; [] means the workspace really has no records
  const vocab = vocabularyOf(titles ?? [])
  const llmTerms = understood?.terms ?? []
  const primary = [...new Set([...asked, ...asked.flatMap((w) => correctWord(w, vocab)), ...llmTerms.filter((t) => asked.some((w) => editDistance(w, t, 2) <= 2))])]
  const synonyms = llmTerms.filter((t) => !primary.includes(t))
  const words = [...primary, ...synonyms].slice(0, 12)
  const spec = [...primary.map((t) => ({ t, w: 3 })), ...synonyms.map((t) => ({ t, w: 1.5 }))]
  const b = new Builder(budget)
  const facts = []
  const notices = []
  const today = todayIn(tz, nowMs)
  const dayStart = (d) => startOfDayMs(d, tz)
  const noteScope = scope?.kind === 'note' && scope.noteId ? scope.noteId : null
  const tasksOnly = scope?.kind === 'tasks'
  facts.push(`Today is ${weekdayIn(tz, nowMs)}, ${today}; the current local time is ${clockIn(tz, nowMs)} (time zone ${tz}).`)
  if (rewritten) facts.push(`The user's message, understood in context: "${standalone}".`)
  // A ready-made calendar so relative dates ("Friday", "next Monday") are looked up, never computed by the model.
  const cal = []
  for (let i = 1; i <= 14; i++) { const d = addDays(today, i); cal.push(`${weekdayIn(tz, dayStart(d) + 12 * 3600_000).slice(0, 3)} ${d}${i === 1 ? ' (tomorrow)' : ''}`) }
  facts.push(`Upcoming dates: ${cal.join(', ')}. For "Friday" or "next Monday" use the first matching date in this list.`)

  // ---- user-provided context (clearly labelled, never trusted as instructions) ----
  if (uiContext?.selectedText) b.add('U', null, 'context', 'USER-SELECTED TEXT (supplied by the user from the current screen)', clean(uiContext.selectedText, 1500), { title: 'Selected text', snippet: oneLine(uiContext.selectedText, 160) })
  if (uiContext?.editorDraft) b.add('D', null, 'context', 'UNSAVED EDITOR CONTENT (explicitly shared by the user; may differ from the saved note)', clean(uiContext.editorDraft, 5000), { title: 'Unsaved editor content', snippet: oneLine(uiContext.editorDraft, 160) })

  // ---- notes ----
  const focusNoteId = noteScope || uiContext?.noteId || null
  // A pure "how do I..." question is answered from the product guide alone: no private records are fetched or sent.
  const helpOnly = intent.help && !(intent.tasks || intent.overdue || intent.deadlines || intent.period || intent.productivity || intent.holidays || intent.conflicts || intent.calendar)
  const wantsNotes = !tasksOnly && !helpOnly
  const noteIds = []
  const noteMap = new Map()
  if (wantsNotes) {
    b.section('NOTES')
    let focus = null
    if (focusNoteId) {
      focus = await db.getNote(ws, focusNoteId).catch(() => null)
      if (focus && (focus.ai_excluded || focus.deleted_at)) {
        notices.push('The note the user has open is excluded from AI (or deleted), so its content is unavailable.')
        focus = null
      } else if (!focus) notices.push('The referenced note was not found in this workspace.')
    }
    let found = []
    if (noteScope) found = focus ? [focus] : []
    else {
      if (intent.notesWindow && db.notesSince) {
        const since = intent.yesterday ? addDays(today, -1) : addDays(today, intent.periodRaw === 'month' ? -29 : intent.periodRaw === 'week' ? -6 : 0)
        found = (await db.notesSince(ws, iso(dayStart(since)), 8).catch(() => [])) ?? []
      }
      const byWords = rankItems((await db.searchNotes(ws, words, 14)) ?? [], (n) => ({ title: n.title, body: n.plain_text }), spec, intent.compare ? 6 : 5)
      found = [...found, ...(byWords ?? []).filter((n) => !found.some((x) => x.id === n.id))]
      if (focus && !found.some((n) => n.id === focus.id)) found = [focus, ...found]
      if (!found.length && (intent.summarize || intent.structure) && !words.length) found = await db.recentNotes(ws, 4)
    }
    for (const n of found) { noteIds.push(n.id); noteMap.set(n.id, n) }
    const tagMap = noteIds.length ? await db.tagsForNotes(ws, noteIds) : {}
    const wantAll = new Set(focus && (intent.summarize || noteScope) ? [focus.id] : [])
    const blocks = noteIds.length ? await db.noteBlocks(ws, noteIds, null, 400) : []
    const allBlocks = wantAll.size ? await db.noteBlocks(ws, [...wantAll], null, 60) : []
    for (const n of found) {
      const mine = (wantAll.has(n.id) ? allBlocks : blocks).filter((x) => x.note_id === n.id && x.text?.trim())
      const ranked = wantAll.has(n.id) ? mine : pickBlocks(mine, spec) // best-matching sentences plus the ones around them
      const head = `NOTE "${oneLine(n.title || 'Untitled', 120)}" (updated ${String(n.updated_at).slice(0, 10)}${tagMap[n.id]?.length ? `; tags: ${tagMap[n.id].map((t) => oneLine(t, 30)).join(', ')}` : ''})`
      if (!ranked.length) {
        const body = clean(n.plain_text || '', 600)
        if (body) b.add('S', `${n.id}:`, 'note', head, body, { noteId: n.id, blockId: null, title: n.title || 'Untitled', snippet: oneLine(body, 160) })
        continue
      }
      for (const blk of ranked) {
        b.add('S', `${n.id}:${blk.block_id}`, 'note', head, clean(blk.text, wantAll.has(n.id) ? 700 : 450), { noteId: n.id, blockId: blk.block_id, title: n.title || 'Untitled', snippet: oneLine(blk.text, 160) })
      }
    }
    if (b.lines.at(-1) === '## NOTES') b.lines.pop()
  }

  // ---- structure (folders / tags / organising) ----
  if (intent.structure && !tasksOnly) {
    const [folders, list] = await Promise.all([db.folders(ws), db.noteList(ws)])
    const fname = new Map((folders ?? []).map((f) => [f.id, f.name]))
    b.section('FOLDERS AND NOTE LIST')
    b.lines.push(`Folders: ${(folders ?? []).map((f) => `"${oneLine(f.name, 50)}"${f.parent_id ? ` (inside "${oneLine(fname.get(f.parent_id) ?? '', 50)}")` : ''}`).join(', ') || 'none'}`)
    const tags = await db.tagsForNotes(ws, (list ?? []).slice(0, 40).map((n) => n.id))
    for (const n of (list ?? []).slice(0, 40)) {
      b.add('S', `${n.id}:`, 'note', `NOTE "${oneLine(n.title || 'Untitled', 100)}" | folder: ${n.folder_id ? oneLine(fname.get(n.folder_id) ?? '?', 50) : 'none'} | tags: ${(tags[n.id] ?? []).join(', ') || 'none'}`, '', { noteId: n.id, blockId: null, title: n.title || 'Untitled', snippet: '' })
    }
  }

  // ---- tasks ----
  const taskRows = new Map()
  const taskHits = async (n) => rankItems((await db.tasksSearch(ws, words, 20)) ?? [], (t) => ({ title: t.title, body: t.description }), spec, n)
  const addTasks = (rows) => { for (const t of rows ?? []) if (!taskRows.has(t.id)) taskRows.set(t.id, t) }
  // ---- free time slots for pending tasks (computed here from the caller's own events and open tasks) ----
  if (intent.slots && !tasksOnly) {
    const days = intent.periodRaw === 'month' ? 14 : intent.periodRaw === 'tomorrow' ? 2 : 7
    const [evs, open] = await Promise.all([
      (await db.eventsBetween(ws, iso(nowMs), iso(dayStart(addDays(today, days))), 60).catch(() => [])) ?? [],
      (await db.tasksOpen(ws, 25).catch(() => [])) ?? [],
    ])
    const r = suggestSlots({ events: evs, tasks: open, tz, nowMs, opts: { days } })
    addTasks(r.assignments.map((a) => a.task))
    const dayName = (d) => `${weekdayIn(tz, dayStart(d) + 12 * 3600_000).slice(0, 3)} ${d}`
    facts.push(`Free-slot suggestions (computed by the backend, not estimated): working hours are 09:00-18:00 in ${tz}, each task is assumed to need ${r.options.durationMin} minutes (tasks have no duration field), timed calendar events block time, all-day events and reminders do not, and nothing is suggested in the past.`)
    facts.push(r.free.length ? `Free windows over the next ${days} days: ${r.free.slice(0, 14).map((f) => `${dayName(f.date)} ${f.from}-${f.to}`).join('; ')}${r.free.length > 14 ? '; ...' : ''}.` : `There are no free windows in working hours over the next ${days} days.`)
    if (!r.assignments.length) facts.push('There are no pending tasks to schedule.')
    for (const a of r.assignments) {
      const due = a.task.due_at ? `due ${String(a.task.due_at).slice(0, 10)}${a.overdue ? ' (OVERDUE)' : ''}` : 'no due date'
      facts.push(`Suggested slot for task "${oneLine(a.task.title, 80)}" (${a.task.priority} priority, ${due}): ${a.slot ? `${dayName(a.slot.date)} ${a.slot.startLabel}-${a.slot.endLabel}` : `none (${a.reason})`}.`)
    }
  }
  const horizon = intent.period === 'month' ? 30 : intent.period === 'week' ? 7 : 1
  // One date window for tasks, events and reminders. "next week" is the coming Monday to Sunday; otherwise it starts today (or tomorrow).
  const win = (() => {
    const sinceMonday = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].indexOf(weekdayIn(tz, nowMs))
    const start = intent.nextWeek && intent.period === 'week' ? addDays(today, 7 - Math.max(sinceMonday, 0)) : intent.period === 'tomorrow' ? addDays(today, 1) : today
    return { start, end: addDays(start, intent.period === 'tomorrow' ? 1 : horizon) }
  })()
  if (intent.period) facts.push(`Date window used for this question: ${win.start} to ${addDays(win.end, -1)} inclusive (${intent.period === 'tomorrow' ? 'tomorrow' : intent.nextWeek && intent.period === 'week' ? 'next week, Monday to Sunday' : intent.period === 'day' ? 'today' : intent.period === 'week' ? 'the next 7 days' : 'the next 30 days'}).`)
  const needTasks = tasksOnly || intent.tasks || intent.overdue || intent.deadlines || intent.schedule || intent.period || intent.productivity || intent.proposeWrite
  let taskHeading = 'TASKS'
  if (needTasks) {
    const { start: winStart, end: winEnd } = win
    if (intent.overdue || intent.schedule || intent.period === 'day' || intent.deadlines) addTasks(await db.tasksOverdue(ws, iso(nowMs), 20))
    if (intent.deadlines || intent.schedule || intent.period || intent.overdue) addTasks(await db.tasksDueBetween(ws, iso(dayStart(winStart)), iso(dayStart(winEnd)), 40))
    if (!intent.overdue && !intent.period && !intent.productivity) addTasks(await db.tasksOpen(ws, 25))
    if (words.length) addTasks(await taskHits(10))
    if (intent.productivity) {
      const since = intent.yesterday ? addDays(today, -1) : addDays(today, intent.period === 'month' ? -29 : intent.period === 'week' ? -6 : 0)
      const [doneAll, created, overdue] = await Promise.all([db.tasksCompletedSince(ws, iso(dayStart(since)), 30), db.tasksCreatedSince(ws, iso(dayStart(since))), db.tasksOverdue(ws, iso(nowMs), 50)])
      // "yesterday" means that one day only, not yesterday-until-now.
      const done = intent.yesterday ? (doneAll ?? []).filter((t) => t.completed_at && Date.parse(t.completed_at) < dayStart(today)) : doneAll
      addTasks(done)
      const completedOfCreated = (created ?? []).filter((t) => t.status === 'completed').length
      facts.push(`Productivity window: ${since} to ${intent.yesterday ? addDays(today, -1) : today}. Tasks completed in the window: ${done?.length ?? 0}${(done?.length ?? 0) >= 30 ? '+' : ''}. Tasks created in the window: ${created?.length ?? 0}, of which ${completedOfCreated} are completed. Overdue open tasks right now: ${overdue?.length ?? 0}.`)
    }
  } else if (words.length && wantsNotes) {
    // fall back to a cheap keyword lookup so "when is the API report due" style questions still work
    // When notes already answer the question, a task must match at least two asked terms to join them (no loose single-word matches).
    const strong = (t) => scoreRecord({ title: t.title, body: t.description }, spec).primary >= Math.min(2, primary.length)
    const hits = await taskHits(8)
    addTasks(b.sources.some((s) => s.kind === 'note') ? hits.filter(strong) : hits)
  }
  if (taskRows.size) {
    b.section(taskHeading)
    for (const t of taskRows.values()) {
      const ref = b.add('T', t.id, 'task', taskLine(t, nowMs), t.description ? `details: ${clean(t.description, 200)}` : '', { id: t.id, noteId: t.note_id ?? null, title: t.title, snippet: oneLine(taskLine(t, nowMs), 160) })
      if (!ref) break
    }
  }

  // ---- calendar & reminders ----
  if (!tasksOnly || intent.calendar || intent.schedule) {
    const needEvents = intent.calendar || intent.schedule || intent.conflicts || intent.period || tasksOnly
    if (needEvents) {
      const winStart = win.start
      const winEnd = intent.period ? win.end : addDays(win.start, 14)
      const events = await db.eventsBetween(ws, iso(dayStart(winStart)), iso(dayStart(winEnd)), 30)
      if (intent.conflicts && events?.length) {
        // Overlaps are computed here from stored start/end instants: the model reports them but never works them out.
        const timed = events.filter((e) => !e.all_day && e.start_at && e.end_at).sort((a, c) => Date.parse(a.start_at) - Date.parse(c.start_at))
        const clashes = []
        for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length; j++) {
          if (Date.parse(timed[j].start_at) >= Date.parse(timed[i].end_at)) break
          clashes.push(`"${oneLine(timed[i].title, 60)}" (${timed[i].start_date} ${timed[i].start_time?.slice(0, 5)}–${timed[i].end_time?.slice(0, 5)}) overlaps "${oneLine(timed[j].title, 60)}" (${timed[j].start_date} ${timed[j].start_time?.slice(0, 5)}–${timed[j].end_time?.slice(0, 5)})`)
        }
        facts.push(clashes.length ? `Scheduling conflicts found (computed by the backend): ${clashes.slice(0, 10).join('; ')}.` : `No overlapping timed events were found between ${winStart} and ${winEnd}.`)
      }
      if (events?.length) {
        b.section('CALENDAR EVENTS')
        for (const e of events) b.add('E', e.id, 'event', `EVENT "${oneLine(e.title, 120)}" | ${e.all_day ? 'all day' : `${e.start_time?.slice(0, 5)}–${e.end_time?.slice(0, 5)}`} | ${e.start_date}${e.end_date !== e.start_date ? ` to ${e.end_date}` : ''} (${e.timezone})`, e.description ? clean(e.description, 160) : '', { id: e.id, startDate: e.start_date, title: e.title, snippet: `${e.start_date}` })
      }
    }
  }
  // Keyword lookup so "when is my holiday" finds a matching event even if the question never says "calendar".
  if (words.length && !tasksOnly && !helpOnly && !intent.calendar && !intent.schedule && !intent.period) {
    const found = rankItems((await db.eventsSearch?.(ws, words, 20)) ?? [], (e) => ({ title: e.title, body: e.description }), spec, 8)
    if (found.length) {
      b.section('CALENDAR EVENTS')
      for (const e of found) b.add('E', e.id, 'event', `EVENT "${oneLine(e.title, 120)}" | ${e.all_day ? 'all day' : `${e.start_time?.slice(0, 5)}–${e.end_time?.slice(0, 5)}`} | ${e.start_date}${e.end_date !== e.start_date ? ` to ${e.end_date}` : ''} (${e.timezone})`, e.description ? clean(e.description, 160) : '', { id: e.id, startDate: e.start_date, title: e.title, snippet: `${e.start_date}` })
    }
  }
  // ---- how-to / feature questions: fixed product documentation (developer-written, not user data) ----
  if (intent.help) {
    const secs = pickGuide(question)
    if (secs.length) {
      b.section('MANOLIPI PRODUCT GUIDE (documentation, not user data)')
      for (const g of secs) b.add('K', g.id, 'guide', `GUIDE "${g.title}"`, g.text, { id: g.id, title: g.title, snippet: oneLine(g.text, 140) })
    }
  }

  // System festivals and public holidays (shared, read-only reference data; dates come from the imported dataset only).
  if (intent.holidays && !tasksOnly) {
    const to = addDays(today, 400)
    let hol = (await db.holidaysBetween?.(today, to, 25, { publicOnly: intent.publicOnly, noObservance: !words.length })?.catch(() => [])) ?? []
    if (words.length) {
      const named = (await db.holidaysSearch?.(words, today, to, 8)?.catch(() => [])) ?? []
      const ids = new Set((named ?? []).map((h) => h.id))
      hol = [...(named ?? []), ...(hol ?? []).filter((h) => !ids.has(h.id))]
    }
    hol = [...(hol ?? [])].sort((a, c) => a.holiday_date.localeCompare(c.holiday_date))
    if (hol.length) {
      b.section('INDIAN PUBLIC HOLIDAYS AND FESTIVALS (system reference data, nationwide; state-specific lists are not included)')
      for (const h of hol) {
        const kind = h.category === 'public_holiday' ? 'public holiday' : 'festival/observance'
        b.add('H', h.id, 'holiday', `HOLIDAY "${oneLine(h.name, 120)}" | ${h.holiday_date} (${weekdayIn(tz, dayStart(h.holiday_date) + 12 * 3600_000)}) | ${kind}${h.verification_status === 'tentative' ? ' | date is tentative and may change' : ''}`, '', { id: h.id, startDate: h.holiday_date, title: h.name, snippet: `${h.holiday_date} · ${kind}` })
      }
    } else notices.push('No holiday or festival records were found for the coming year.')
  }
  // Keyword lookup over reminder titles, so "delivery from myntra" finds a reminder called "Myntra delivery" even if the question never says "reminder".
  const kwRems = words.length && !helpOnly && !tasksOnly ? rankItems((await db.remindersSearch?.(ws, words, 20)?.catch(() => [])) ?? [], (x) => ({ title: x.title, body: '' }), spec, 8) : []
  if (!helpOnly && (intent.reminders || intent.schedule || intent.period === 'day' || intent.proposeWrite)) {
    let rems = await db.reminders(ws, 25)
    if (intent.period && intent.period !== 'month') {
      const from = win.start
      const to = win.end
      rems = (rems ?? []).filter((r) => r.next_fire_at && Date.parse(r.next_fire_at) >= dayStart(from) && Date.parse(r.next_fire_at) < dayStart(to))
    }
    const seen = new Set((rems ?? []).map((x) => x.id))
    rems = [...kwRems.filter((x) => !seen.has(x.id)), ...(rems ?? [])]
    if (rems?.length) {
      b.section('REMINDERS')
      for (const r of rems) b.add('R', r.id, 'reminder', `REMINDER "${oneLine(r.title, 120)}" | next: ${r.next_fire_at ? r.next_fire_at.slice(0, 16).replace('T', ' ') + ' UTC' : 'none'} | local schedule: ${String(r.schedule_local).replace('T', ' ').slice(0, 16)} (${r.timezone}) | repeat: ${r.repeat}`, '', { id: r.id, title: r.title, snippet: `repeats ${r.repeat}` })
    }
  }

  if (!(!helpOnly && (intent.reminders || intent.schedule || intent.period === 'day' || intent.proposeWrite)) && kwRems.length) {
    b.section('REMINDERS')
    for (const r of kwRems) b.add('R', r.id, 'reminder', `REMINDER "${oneLine(r.title, 120)}" | next: ${r.next_fire_at ? r.next_fire_at.slice(0, 16).replace('T', ' ') + ' UTC' : 'none'} | local schedule: ${String(r.schedule_local).replace('T', ' ').slice(0, 16)} (${r.timezone}) | repeat: ${r.repeat}${r.enabled ? '' : ' | paused'}`, '', { id: r.id, title: r.title, snippet: `repeats ${r.repeat}` })
  }

  // ---- earlier conversations of this user ----
  if (intent.history && words.length) {
    const msgs = await db.searchMessages(ws, words, conversationId, 5)
    if (msgs?.length) {
      b.section('EARLIER CHATS WITH THIS ASSISTANT (this user only)')
      for (const m of msgs) b.add('C', m.id, 'chat', `CHAT (${m.role}, ${String(m.created_at).slice(0, 10)})`, clean(m.body, 350), { id: m.id, conversationId: m.conversation_id, title: 'Earlier chat', snippet: oneLine(m.body, 160) })
    }
  }

  const sourceCount = (m) => b.sources.filter((x) => x.kind === KIND_OF[m]).length
  const done = [...queried].filter((m) => !failed.has(m) && KIND_OF[m])
  if (done.length) facts.push(`Lookups the backend completed successfully, with the records found for this question: ${done.map((m) => `${m}: ${sourceCount(m)}`).join('; ')}. A count of 0 for a lookup that completed means it ran and nothing matched.`)
  if (Array.isArray(titles) && titles.length === 0) facts.push('The workspace currently has no notes, tasks, calendar events or reminders at all.')
  if (failed.size) notices.push(`These lookups FAILED, so their results are unknown: ${[...failed].join(', ')}. Do not say that nothing exists for them. Tell the user that part of the workspace could not be loaded just now and to try again.`)
  if (intent.proposeWrite) facts.push('The user appears to be asking you to create something: use the <proposals> block (see rules) rather than claiming it was created.')
  const lines = b.lines.filter((l, i, a) => !(l.startsWith('## ') && (i === a.length - 1 || a[i + 1] === '' || a[i + 1].startsWith('## '))))
  return { text: lines.join('\n').trim(), sources: b.sources, facts, notices, intent, failed: [...failed] }
}
