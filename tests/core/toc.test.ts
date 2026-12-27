import { describe, it, expect } from 'vitest'
import { insertToc } from '../../src/core/toc'

describe('insertToc', () => {
  it('prepends a linked Table of Contents for headings up to maxDepth', () => {
    const html =
      '<h1>Title</h1><p>Intro</p><h2>Section One</h2><p>A</p><h3>Sub 1.1</h3><h4>Deep</h4><h2>Section Two</h2>'
    const out = insertToc(html, { maxDepth: 3 })
    expect(out).toContain('<h2>Contents</h2>')
    expect(out).toContain('href="#title"')
    expect(out).toContain('href="#section-one"')
    expect(out).toContain('href="#sub-11"')
    expect(out).toContain('href="#section-two"')
    expect(out).not.toContain('href="#deep"')
    // Heading IDs are assigned so links resolve immediately.
    expect(out).toContain('<h1 id="title">Title</h1>')
    expect(out).toContain('<h2 id="section-one">Section One</h2>')
    expect(out).toContain('<h3 id="sub-11">Sub 1.1</h3>')
    expect(out.indexOf('Contents')).toBeLessThan(out.indexOf('Title'))
  })

  it('disambiguates duplicate heading titles matching githubSlug rules', () => {
    const html = '<h2>Notes</h2><h2>Notes</h2><h3>Notes</h3>'
    const out = insertToc(html, { maxDepth: 3 })
    expect(out).toContain('href="#notes"')
    expect(out).toContain('href="#notes-1"')
    expect(out).toContain('href="#notes-2"')
  })

  it('returns html unchanged when there are no matching headings', () => {
    const html = '<p>Just prose.</p><h4>Too deep</h4>'
    expect(insertToc(html, { maxDepth: 3 })).toBe(html)
  })

  it('clamps maxDepth between 1 and 6 and preserves footnote-free heading text', () => {
    const html = '<h1>Top<sup class="fnref">1</sup></h1><h2>Sub</h2>'
    const out = insertToc(html, { maxDepth: 99 })
    expect(out).toContain('>Top<')
    expect(out).not.toContain('>Top1<')
    expect(out).toContain('href="#sub"')
    const shallow = insertToc(html, { maxDepth: 1 })
    expect(shallow).toContain('href="#top"')
    expect(shallow).not.toContain('href="#sub"')
  })
})
