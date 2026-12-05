// Helpers over Tiptap/ProseMirror JSON: searchable text projection, block lookup, Markdown export.
import type { EditorJSON } from './types'

export const EMPTY_DOC: EditorJSON = { type: 'doc', content: [{ type: 'paragraph' }] }

/** Node types that carry a stable `blockId` (see features/notes/blockId.ts). */
export const BLOCK_TYPES = ['paragraph', 'heading', 'taskItem', 'listItem', 'codeBlock', 'blockquote']

function inlineText(node: EditorJSON): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(inlineText).join('')
}

function walkText(node: EditorJSON, out: string[]) {
  if (node.type === 'text') {
    out.push(node.text ?? '')
    return
  }
  const isBlock = ['paragraph', 'heading', 'codeBlock'].includes(node.type)
  for (const c of node.content ?? []) walkText(c, out)
  if (isBlock) out.push('\n')
}

export function plainTextOf(doc: EditorJSON): string {
  const out: string[] = []
  walkText(doc, out)
  return out.join('').replace(/\n{3,}/g, '\n\n').trim()
}

export interface BlockText {
  blockId: string
  text: string
  type: string
}

/** Every identified block with its own text (a taskItem's text excludes nested items). */
export function blocksOf(doc: EditorJSON): BlockText[] {
  const out: BlockText[] = []
  const visit = (n: EditorJSON) => {
    const id = n.attrs?.blockId as string | undefined
    if (id && BLOCK_TYPES.includes(n.type)) {
      const own = (n.content ?? []).filter((c) => !['bulletList', 'orderedList', 'taskList'].includes(c.type))
      out.push({ blockId: id, type: n.type, text: own.map(inlineText).join(' ').trim() })
    }
    for (const c of n.content ?? []) visit(c)
  }
  visit(doc)
  return out
}

export function findBlock(doc: EditorJSON, blockId: string): BlockText | undefined {
  return blocksOf(doc).find((b) => b.blockId === blockId)
}

function marksWrap(text: string, marks: EditorJSON['marks']): string {
  let s = text
  for (const m of marks ?? []) {
    if (m.type === 'bold') s = `**${s}**`
    else if (m.type === 'italic') s = `*${s}*`
    else if (m.type === 'strike') s = `~~${s}~~`
    else if (m.type === 'code') s = `\`${s}\``
    else if (m.type === 'link') s = `[${s}](${String(m.attrs?.href ?? '')})`
  }
  return s
}

function inlineMd(node: EditorJSON): string {
  if (node.type === 'text') return marksWrap(node.text ?? '', node.marks)
  if (node.type === 'hardBreak') return '  \n'
  return (node.content ?? []).map(inlineMd).join('')
}

function blockMd(node: EditorJSON, indent = ''): string {
  switch (node.type) {
    case 'heading':
      return `${'#'.repeat(Number(node.attrs?.level ?? 1))} ${inlineMd(node)}`
    case 'paragraph':
      return indent + inlineMd(node)
    case 'codeBlock':
      return '```\n' + (node.content ?? []).map((c) => c.text ?? '').join('') + '\n```'
    case 'blockquote':
      return (node.content ?? []).map((c) => `> ${blockMd(c)}`).join('\n')
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const ordered = node.type === 'orderedList'
      return (node.content ?? [])
        .map((item, i) => {
          const [first, ...rest] = item.content ?? []
          const bullet = node.type === 'taskList' ? `- [${item.attrs?.checked ? 'x' : ' '}] ` : ordered ? `${i + 1}. ` : '- '
          const head = indent + bullet + (first ? inlineMd(first) : '')
          const nested = rest.map((r) => blockMd(r, indent + '  ')).join('\n')
          return nested ? `${head}\n${nested}` : head
        })
        .join('\n')
    }
    default:
      return (node.content ?? []).map((c) => blockMd(c, indent)).join('\n\n')
  }
}

export function docToMarkdown(title: string, doc: EditorJSON): string {
  const body = (doc.content ?? []).map((n) => blockMd(n)).join('\n\n')
  return `# ${title}\n\n${body}\n`
}

/** Build a doc from simple lines. Lines beginning with "[ ] " / "[x] " become checklist items. */
export function docFromLines(lines: string[], idPrefix = 'b'): EditorJSON {
  const content: EditorJSON[] = []
  let items: EditorJSON[] = []
  let n = 0
  const id = () => `${idPrefix}${++n}`
  const flush = () => {
    if (items.length) content.push({ type: 'taskList', content: items })
    items = []
  }
  for (const line of lines) {
    const m = /^\[( |x)\]\s+(.*)$/.exec(line)
    if (m) {
      items.push({
        type: 'taskItem',
        attrs: { checked: m[1] === 'x', blockId: id() },
        content: [{ type: 'paragraph', attrs: { blockId: id() }, content: m[2] ? [{ type: 'text', text: m[2] }] : undefined }],
      })
    } else {
      flush()
      const h = /^(#{1,3})\s+(.*)$/.exec(line)
      if (h) content.push({ type: 'heading', attrs: { level: h[1].length, blockId: id() }, content: [{ type: 'text', text: h[2] }] })
      else content.push({ type: 'paragraph', attrs: { blockId: id() }, content: line ? [{ type: 'text', text: line }] : undefined })
    }
  }
  flush()
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}
