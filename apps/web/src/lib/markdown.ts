import createDOMPurify from 'dompurify'
import { marked } from 'marked'

const purify = createDOMPurify(typeof window === 'undefined' ? undefined : window)

/** Markdown from the library is untrusted; scripts and event handlers are stripped. */
export function renderMarkdown(source: string): string {
  const html = marked.parse(source, { async: false })
  return purify.sanitize(html, { USE_PROFILES: { html: true } })
}
