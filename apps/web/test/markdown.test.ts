import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

const dom = new JSDOM('')
Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true })

// The sanitizer binds to `window` at module load, so the DOM has to exist first.
const { renderMarkdown } = await import('../src/lib/markdown')

describe('renderMarkdown', () => {
  it('keeps normal formatting', () => {
    const html = renderMarkdown('## 小标题\n\n**加重**和[链接](https://example.com)')
    expect(html).toContain('<h2>')
    expect(html).toContain('<strong>')
    expect(html).toContain('href="https://example.com"')
  })

  it('drops event handlers from raw html', () => {
    const html = renderMarkdown('<img src="x.png" onerror="alert(1)"><div onclick="steal()">hi</div>')
    expect(html).toContain('src="x.png"')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('onclick')
  })

  it('drops javascript: links and script tags', () => {
    const html = renderMarkdown('[点我](javascript:alert(1))\n\n<script>alert(2)</script>')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<script')
  })
})
