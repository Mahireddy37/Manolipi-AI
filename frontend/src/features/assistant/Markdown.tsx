import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'

/** Safe Markdown subset rendered as React elements (no HTML is ever injected): headings, lists, tables, code, quotes, emphasis, links, [n] markers. */

const INLINE_SRC = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\[\d+\])/g

function inline(text: string, nSources: number): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  const re = new RegExp(INLINE_SRC.source, 'g')
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    const k = m.index
    if (t.startsWith('`')) out.push(<code key={k} className="rounded bg-hover px-1 py-0.5 font-mono text-[0.85em]">{t.slice(1, -1)}</code>)
    else if (t.startsWith('**') || t.startsWith('__')) out.push(<strong key={k}>{inline(t.slice(2, -2), nSources)}</strong>)
    else if (t.startsWith('*')) out.push(<em key={k}>{inline(t.slice(1, -1), nSources)}</em>)
    else if (t.startsWith('[') && t.includes('](')) {
      const i = t.indexOf('](')
      out.push(<a key={k} href={t.slice(i + 2, -1)} target="_blank" rel="noopener noreferrer" className="text-primary underline">{t.slice(1, i)}</a>)
    } else {
      const n = Number(t.slice(1, -1))
      out.push(n >= 1 && n <= nSources ? <sup key={k} className="ml-0.5 rounded bg-primary-soft px-1 text-[0.68rem] font-semibold text-primary">{n}</sup> : t)
    }
    last = k + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [done, setDone] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(code).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {}) }
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-line bg-bg">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-xs text-muted">
        <span>{lang || 'text'}</span>
        <button type="button" onClick={copy} className="inline-flex cursor-pointer items-center gap-1 hover:text-ink">{done ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}{done ? 'Copied' : 'Copy'}</button>
      </div>
      <pre className="overflow-x-auto p-3 text-[0.8rem] leading-relaxed"><code className="font-mono">{code}</code></pre>
    </div>
  )
}

const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('-')
const isRow = (l: string) => l.includes('|')

export function Markdown({ text, nSources = 0 }: { text: string; nSources?: number }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0
  const para = (buf: string[]) => buf.length && blocks.push(<p key={key++}>{buf.flatMap((l, j) => (j ? [<br key={`b${j}`} />, ...inline(l, nSources)] : inline(l, nSources)))}</p>)
  let buf: string[] = []
  const flush = () => { para(buf); buf = [] }

  while (i < lines.length) {
    const l = lines[i]
    const fence = /^\s*```(\w*)\s*$/.exec(l)
    if (fence) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++])
      i++
      blocks.push(<CodeBlock key={key++} code={code.join('\n')} lang={fence[1]} />)
      continue
    }
    if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      flush()
      const head = cells(l)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && isRow(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={key++} className="my-2 overflow-x-auto rounded-xl border border-line">
          <table className="w-full border-collapse text-left text-[0.85rem]">
            <thead className="bg-hover"><tr>{head.map((h, c) => <th key={c} className="px-3 py-1.5 font-semibold">{inline(h, nSources)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri} className="border-t border-line">{head.map((_, c) => <td key={c} className="px-3 py-1.5 align-top">{inline(r[c] ?? '', nSources)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l)
    if (h) { flush(); blocks.push(<p key={key++} className={`font-semibold ${h[1].length <= 2 ? 'text-base' : 'text-sm'}`}>{inline(h[2], nSources)}</p>); i++; continue }
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { flush(); blocks.push(<hr key={key++} className="border-line" />); i++; continue }
    if (/^\s*>\s?/.test(l)) {
      flush()
      const q: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(<blockquote key={key++} className="border-l-2 border-line-strong pl-3 text-muted">{inline(q.join(' '), nSources)}</blockquote>)
      continue
    }
    const ul = /^\s*[-*•]\s+/.test(l)
    const ol = /^\s*\d+[.)]\s+/.test(l)
    if (ul || ol) {
      flush()
      const re = ul ? /^\s*[-*•]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/
      const items: string[] = []
      while (i < lines.length && re.test(lines[i])) items.push(re.exec(lines[i++])![1])
      const Tag = ul ? 'ul' : 'ol'
      blocks.push(<Tag key={key++} className={`${ul ? 'list-disc' : 'list-decimal'} space-y-0.5 pl-5`}>{items.map((t, j) => <li key={j}>{inline(t, nSources)}</li>)}</Tag>)
      continue
    }
    if (!l.trim()) { flush(); i++; continue }
    buf.push(l)
    i++
  }
  flush()
  return <div className="space-y-2 break-words text-sm leading-relaxed">{blocks}</div>
}
