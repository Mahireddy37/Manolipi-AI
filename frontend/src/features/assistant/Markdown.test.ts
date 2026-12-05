import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

const html = (t: string, n = 0) => renderToStaticMarkup(createElement(Markdown, { text: t, nSources: n }))

describe('Markdown', () => {
  it('renders tables, code blocks, lists, emphasis and citation markers', () => {
    const out = html('Hi **there** `x`\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- one [1]\n- two\n\n```sql\nSELECT 1;\n```', 1)
    expect(out).toContain('<table')
    expect(out).toContain('<th')
    expect(out).toContain('<strong>there</strong>')
    expect(out).toContain('<ul')
    expect(out).toContain('<sup')
    expect(out).toContain('SELECT 1;')
  })
  it('never injects raw HTML', () => {
    const out = html('<img src=x onerror=alert(1)> [x](javascript:alert(1))')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('href="javascript')
  })
})
