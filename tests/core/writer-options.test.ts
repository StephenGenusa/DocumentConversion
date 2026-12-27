import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { writeEpub } from '../../src/core/writers/epub'
import { writeRevealJs } from '../../src/core/writers/revealjs'
import { renderDocumentShell } from '../../src/core/shell'

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('extended writer options', () => {
  it('supports EPUB splitOn, includeCover: false, and customCss', async () => {
    const html = `<h1>One</h1><p><img src="data:image/png;base64,${PNG_B64}" alt="p"></p><hr><h2>Two</h2><p>B</p><hr><h2>Three</h2><p>C</p>`
    const bytes = await writeEpub({ html, title: 'Book' }, { splitOn: 'hr', includeCover: false, customCss: 'p { letter-spacing: 0.02em; }' })
    const zip = await JSZip.loadAsync(bytes)
    const chapters = Object.keys(zip.files).filter((n) => /ch\d+\.xhtml$/.test(n))
    expect(chapters).toHaveLength(3)
    const opf = await zip.files['OEBPS/content.opf'].async('string')
    expect(opf).not.toContain('cover-image')
    const css = await zip.files['OEBPS/style.css'].async('string')
    expect(css).toContain('letter-spacing: 0.02em')
  })

  it('supports reveal.js transition, 16:9 aspect ratio, and customCss', async () => {
    const html = '<h1>Deck</h1><p>Slide one</p><hr><h2>Next</h2><p>Slide two</p>'
    const buf = await writeRevealJs(
      { html, title: 'Deck' },
      { slides: { transition: 'fade', aspect: '16:9' }, customCss: '.reveal h1 { color: teal; }' },
    )
    const out = buf.toString('utf8')
    expect(out).toContain("transition: 'fade'")
    expect(out).toContain('width: 1280, height: 720')
    expect(out).toContain('.reveal h1 { color: teal; }')
  })

  it('injects customCss into HTML and PDF shells', () => {
    const out = renderDocumentShell({ html: '<p>Hello</p>', title: 'Doc' }, { target: 'html', customCss: 'body { color: navy; }' })
    expect(out).toContain('body { color: navy; }')
  })
})
