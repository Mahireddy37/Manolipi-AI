import { blocksOf } from '../../data/editorDoc'
import type { Note, Task } from '../../data/types'

export interface NoteHit {
  note: Note
  snippet: string
  blockId: string | null
  matchedIn: ('title' | 'content' | 'tags')[]
  score: number
}

export const terms = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean)

/** Title, text and tag search. Every term must appear somewhere in the note (AND). */
export function searchNotes(notes: Note[], query: string): NoteHit[] {
  const ts = terms(query)
  if (!ts.length) return []
  const hits: NoteHit[] = []
  for (const note of notes) {
    if (note.deletedAt || note.archivedAt) continue
    const title = note.title.toLowerCase()
    const text = note.plainText.toLowerCase()
    const tags = note.tags.join(' ').toLowerCase()
    if (!ts.every((t) => title.includes(t) || text.includes(t) || tags.includes(t))) continue
    const matchedIn: NoteHit['matchedIn'] = []
    if (ts.some((t) => title.includes(t))) matchedIn.push('title')
    if (ts.some((t) => text.includes(t))) matchedIn.push('content')
    if (ts.some((t) => tags.includes(t))) matchedIn.push('tags')
    const blocks = blocksOf(note.contentJson)
    const block = blocks.find((b) => ts.some((t) => b.text.toLowerCase().includes(t)))
    const snippet = block?.text || note.plainText.slice(0, 160)
    hits.push({ note, snippet: snippet.length > 200 ? `${snippet.slice(0, 200)}…` : snippet, blockId: block?.blockId ?? null, matchedIn, score: (matchedIn.includes('title') ? 3 : 0) + (matchedIn.includes('tags') ? 2 : 0) + (matchedIn.includes('content') ? 1 : 0) })
  }
  return hits.sort((a, b) => b.score - a.score || b.note.updatedAt.localeCompare(a.note.updatedAt))
}

export function searchTasks(tasks: Task[], query: string): Task[] {
  const ts = terms(query)
  if (!ts.length) return []
  return tasks.filter((t) => {
    const hay = `${t.title} ${t.description} ${t.tags.join(' ')}`.toLowerCase()
    return ts.every((x) => hay.includes(x))
  })
}
