import { parseDocument } from 'htmlparser2'
import { Element, type AnyNode } from 'domhandler'
import render from 'dom-serializer'
import { githubSlug, textOf } from './heading-anchors'

/**
 * Generate an in-document Table of Contents from heading elements (`h1`–`h6`).
 *
 * Uses the exact same GitHub slug algorithm as `heading-anchors.ts` so links
 * work across PDF (bookmarks + internal links), HTML, EPUB, AZW3, Word
 * (bookmarks), Markdown, and reveal.js slides.
 */

export interface TocOptions {
  /** Deepest heading level to include (1–6, default 3). */
  maxDepth?: number
  /** Heading label above the list (default "Contents"). */
  title?: string
}

const HEADING = /^h([1-6])$/

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(s: string): string {
  return escapeText(s).replace(/"/g, '&quot;')
}

function walk(nodes: AnyNode[], visit: (el: Element) => void): void {
  for (const n of nodes) {
    if (n instanceof Element) {
      visit(n)
      walk(n.children, visit)
    }
  }
}

export function insertToc(html: string, opts: TocOptions = {}): string {
  if (!/<h[1-6]\b/i.test(html)) return html
  const maxDepth = Math.min(6, Math.max(1, Math.round(opts.maxDepth ?? 3)))
  const root = parseDocument(html)
  const headings: Array<{ el: Element; level: number; text: string }> = []
  const taken = new Set<string>()
  const counts = new Map<string, number>()

  walk(root.children, (el) => {
    if (el.attribs.id) taken.add(el.attribs.id)
    const m = HEADING.exec(el.name.toLowerCase())
    if (!m) return
    const level = Number(m[1])
    const text = textOf(el.children).replace(/\s+/g, ' ').trim()
    if (!text) return
    headings.push({ el, level, text })
  })

  // Number every heading (even deeper ones) to stay in step with heading-anchors.ts.
  const entries: Array<{ level: number; text: string; id: string }> = []
  for (const h of headings) {
    let id = h.el.attribs.id
    if (!id) {
      const base = githubSlug(h.text) || 'section'
      let n = counts.get(base) ?? 0
      id = n === 0 ? base : `${base}-${n}`
      while (taken.has(id)) id = `${base}-${++n}`
      counts.set(base, n + 1)
      taken.add(id)
      if (h.level <= maxDepth) h.el.attribs.id = id
    }
    if (h.level <= maxDepth) entries.push({ level: h.level, text: h.text, id })
  }

  if (entries.length === 0) return html

  const minLevel = Math.min(...entries.map((e) => e.level))
  const listHtml = buildNestedList(entries, minLevel)
  const heading = escapeText(opts.title?.trim() || 'Contents')
  const tocBlock = `<nav class="toc"><h2>${heading}</h2>\n${listHtml}\n</nav>\n`
  return tocBlock + render(root.children, { encodeEntities: 'utf8' })
}

function buildNestedList(entries: Array<{ level: number; text: string; id: string }>, baseLevel: number): string {
  const lines: string[] = []
  let depth = 0
  for (const entry of entries) {
    const targetDepth = Math.max(1, entry.level - baseLevel + 1)
    while (depth < targetDepth) {
      lines.push('<ul>')
      depth++
    }
    while (depth > targetDepth) {
      lines.push('</ul>')
      depth--
    }
    lines.push(`<li><a href="#${escapeAttr(entry.id)}">${escapeText(entry.text)}</a></li>`)
  }
  while (depth > 0) {
    lines.push('</ul>')
    depth--
  }
  return lines.join('\n')
}
