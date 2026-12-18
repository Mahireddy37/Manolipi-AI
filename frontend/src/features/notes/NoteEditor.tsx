import { useCallback, useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Bold, CheckSquare, Code, Code2, Heading1, Heading2, Heading3, Italic, Link2, List, ListOrdered, ListTodo, Redo2, Strikethrough, Undo2 } from 'lucide-react'
import { BlockId } from './blockId'
import { IconButton, Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Input } from '../../components/ui/Form'
import { useToast } from '../../components/ui/Toast'
import { createNote, saveNoteContent } from '../../data/repository'
import { BLOCK_TYPES } from '../../data/editorDoc'
import type { Note } from '../../data/types'
import { TaskFormDialog, type TaskDraft } from '../tasks/TaskFormDialog'

export type SaveState = 'saved' | 'saving' | 'error'

const DEBOUNCE_MS = 800 // DPR: short debounce autosave

interface Props {
  note: Note
  readOnly?: boolean
  focusBlockId?: string | null
  onSaveState: (s: SaveState, message?: string) => void
  registerRetry: (fn: () => void) => void
}

export function NoteEditor({ note, readOnly, focusBlockId, onSaveState, registerRetry }: Props) {
  const toast = useToast()
  const revision = useRef(note.revision)
  const timer = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  const editorRef = useRef<Editor | null>(null)
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  const [linkError, setLinkError] = useState('')

  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    const ed = editorRef.current
    if (!ed || !dirty.current) return
    const res = saveNoteContent(note.id, ed.getJSON() as never, revision.current)
    if (res.ok) {
      revision.current = res.revision
      dirty.current = false
      onSaveState('saved')
    } else if (res.reason === 'conflict') {
      // Never silently discard: keep the user's text as a recovery copy.
      const copy = createNote({ folderId: note.folderId, title: `${note.title} (recovered copy)`, doc: ed.getJSON() as never, tags: note.tags })
      dirty.current = false
      onSaveState('error', `This note changed elsewhere. Your edits were kept in “${copy.title}”.`)
    } else {
      onSaveState('error', res.reason === 'storage' ? 'Browser storage refused the save. Your text is still here — retry.' : 'This note no longer exists.')
    }
  }, [note.id, note.folderId, note.title, note.tags, onSaveState])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'], HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } }),
      Placeholder.configure({ placeholder: 'Start writing… use the toolbar for headings, lists and checklists.' }),
      BlockId,
    ],
    content: note.contentJson,
    editable: !readOnly,
    editorProps: {
      attributes: { 'aria-label': 'Note content', role: 'textbox', 'aria-multiline': 'true' },
      // Browsers never follow links inside an editable area, so Ctrl/Cmd+Click opens them in a new tab here. A plain click
      // keeps placing the cursor; read-only notes are not editable and already follow links natively.
      handleDOMEvents: {
        click: (view, event) => {
          if (!view.editable || event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
          const a = (event.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
          if (!a || !view.dom.contains(a) || !/^(https?:|mailto:)/i.test(a.href)) return false
          event.preventDefault()
          window.open(a.href, '_blank', 'noopener,noreferrer')
          return true
        },
      },
    },
    onUpdate: () => {
      dirty.current = true
      onSaveState('saving')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, DEBOUNCE_MS)
    },
  })
  editorRef.current = editor

  useEffect(() => {
    registerRetry(() => {
      dirty.current = true
      onSaveState('saving')
      flush()
    })
  }, [flush, registerRetry, onSaveState])

  useEffect(() => editor?.setEditable(!readOnly), [editor, readOnly])

  // The note changed elsewhere (another tab or device, via realtime). With no unsaved typing here, show the new content in
  // place. With unsaved typing, leave the editor alone: the next save detects the revision conflict and keeps the user's text
  // as a recovered copy, so nothing is ever lost or silently overwritten.
  useEffect(() => {
    if (!editor || note.revision === revision.current || dirty.current) return
    revision.current = note.revision
    if (JSON.stringify(editor.getJSON()) !== JSON.stringify(note.contentJson)) editor.commands.setContent(note.contentJson as never, false)
  }, [editor, note.revision, note.contentJson])

  // Flush on navigation away / tab close.
  useEffect(() => {
    const onHide = () => flush()
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('beforeunload', onHide)
      flush()
    }
  }, [flush])

  // Deep link: scroll to + flash the block referenced by ?block=
  useEffect(() => {
    if (!editor || !focusBlockId) return
    const id = window.setTimeout(() => {
      const el = editor.view.dom.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(focusBlockId)}"]`)
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        el.classList.add('block-flash')
        window.setTimeout(() => el.classList.remove('block-flash'), 2600)
      }
    }, 150)
    return () => window.clearTimeout(id)
  }, [editor, focusBlockId, note.id])

  if (!editor) return null

  const createTaskFromSelection = () => {
    const { state } = editor
    const { from, to, empty, $from } = state.selection
    let blockId: string | null = null
    let text = ''
    // Prefer the enclosing checklist item, else the innermost identified block.
    for (let d = $from.depth; d > 0; d--) {
      const n = $from.node(d)
      if (n.type.name === 'taskItem') {
        blockId = (n.attrs.blockId as string) ?? null
        text = n.firstChild?.textContent ?? n.textContent
        break
      }
    }
    if (!blockId) {
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d)
        if (BLOCK_TYPES.includes(n.type.name) && n.attrs.blockId) {
          blockId = n.attrs.blockId as string
          text = n.textContent
          break
        }
      }
    }
    if (!empty) text = state.doc.textBetween(from, to, ' ')
    text = text.trim()
    if (!text) {
      toast('Select some text or put the cursor in a checklist item first.', 'error')
      return
    }
    flush() // make sure the source block exists in the stored note
    setTaskDraft({ title: text.length > 140 ? `${text.slice(0, 137)}…` : text, noteId: note.id, sourceBlockId: blockId, sourceText: text.slice(0, 280) })
  }

  const openLink = () => {
    setLinkUrl((editor.getAttributes('link').href as string) ?? 'https://')
    setLinkError('')
    setLinkOpen(true)
  }
  const applyLink = () => {
    const url = linkUrl.trim()
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return setLinkOpen(false)
    }
    if (!/^(https?:\/\/|mailto:)/i.test(url)) return setLinkError('Links must start with http://, https:// or mailto:')
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    setLinkOpen(false)
  }

  const b = (label: string, icon: React.ReactNode, run: () => void, active?: boolean, disabled?: boolean) => (
    <IconButton label={label} active={active} disabled={disabled || readOnly} onClick={run}>{icon}</IconButton>
  )
  const chain = () => editor.chain().focus()

  return (
    <div className="mf-editor">
      <div role="toolbar" aria-label="Formatting" className="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap items-center gap-0.5 rounded-lg border border-line bg-surface/95 px-1.5 py-1 backdrop-blur">
        {b('Heading 1', <Heading1 size={17} />, () => chain().toggleHeading({ level: 1 }).run(), editor.isActive('heading', { level: 1 }))}
        {b('Heading 2', <Heading2 size={17} />, () => chain().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 }))}
        {b('Heading 3', <Heading3 size={17} />, () => chain().toggleHeading({ level: 3 }).run(), editor.isActive('heading', { level: 3 }))}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        {b('Bold', <Bold size={16} />, () => chain().toggleBold().run(), editor.isActive('bold'))}
        {b('Italic', <Italic size={16} />, () => chain().toggleItalic().run(), editor.isActive('italic'))}
        {b('Strikethrough', <Strikethrough size={16} />, () => chain().toggleStrike().run(), editor.isActive('strike'))}
        {b('Inline code', <Code size={16} />, () => chain().toggleCode().run(), editor.isActive('code'))}
        {b('Link', <Link2 size={16} />, openLink, editor.isActive('link'))}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        {b('Bullet list', <List size={17} />, () => chain().toggleBulletList().run(), editor.isActive('bulletList'))}
        {b('Numbered list', <ListOrdered size={17} />, () => chain().toggleOrderedList().run(), editor.isActive('orderedList'))}
        {b('Checklist', <ListTodo size={17} />, () => chain().toggleTaskList().run(), editor.isActive('taskList'))}
        {b('Code block', <Code2 size={17} />, () => chain().toggleCodeBlock().run(), editor.isActive('codeBlock'))}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        {b('Undo', <Undo2 size={16} />, () => chain().undo().run(), false, !editor.can().undo())}
        {b('Redo', <Redo2 size={16} />, () => chain().redo().run(), false, !editor.can().redo())}
        <div className="ml-auto">
          <Button size="sm" variant="secondary" icon={<CheckSquare size={15} />} disabled={readOnly} onClick={createTaskFromSelection} title="Turn the selection or current checklist item into a linked task">
            Create task
          </Button>
        </div>
      </div>

      <EditorContent editor={editor} />

      <Dialog open={linkOpen} onClose={() => setLinkOpen(false)} title="Edit link" width="sm" footer={<><Button onClick={() => setLinkOpen(false)}>Cancel</Button><Button variant="primary" onClick={applyLink}>Apply</Button></>}>
        <form onSubmit={(e) => { e.preventDefault(); applyLink() }} className="space-y-1">
          <label htmlFor="link-url" className="text-xs font-medium text-muted">URL (leave empty to remove the link)</label>
          <Input id="link-url" data-autofocus value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
          {linkError && <p role="alert" className="text-xs text-danger">{linkError}</p>}
        </form>
      </Dialog>

      <TaskFormDialog
        open={!!taskDraft}
        onClose={() => setTaskDraft(null)}
        draft={taskDraft ?? undefined}
        offerReminder
      />
    </div>
  )
}
