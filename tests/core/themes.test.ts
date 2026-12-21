import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import {
  APP_THEMES,
  DEFAULT_APP_THEME,
  DEFAULT_DOCUMENT_THEME,
  DEFAULT_SLIDE_THEME,
  DOCUMENT_THEMES,
  DOCUMENT_THEME_LABELS,
  DOCUMENT_THEME_TARGETS,
  SLIDE_THEMES,
  SLIDE_THEME_LABELS,
  documentThemeCss,
  epubThemeCss,
  isAppTheme,
  isDocumentTheme,
  isSlideTheme,
  normalizeDocumentTheme,
  normalizeSlideTheme,
  slideThemeCss,
} from '../../src/core/themes'
import { renderDocumentShell } from '../../src/core/shell'
import { writeHtml } from '../../src/core/writers/html'
import { writeEpub } from '../../src/core/writers/epub'
import { writeRevealJs, codeCss } from '../../src/core/writers/revealjs'
import { REVEAL_CSS } from '../../src/core/assets/reveal.generated'
import { DARK_CODE_GROUND } from '../../src/core/hljs'
import { createPdfWriter } from '../../src/core/writers/pdf'
import type { HubDocument } from '../../src/core/types'

const sampleDoc: HubDocument = {
  title: 'Quarterly Notes',
  html:
    '<h1>Quarterly Notes</h1>' +
    '<p>Summary text.</p>' +
    '<h2>Details</h2>' +
    '<blockquote><p>A callout note.</p></blockquote>' +
    '<table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table>' +
    '<pre><code class="language-ts">const x: number = 42</code></pre>',
}

describe('theme catalog and validators', () => {
  it('defines app, document, and slide themes with defaults and labels', () => {
    expect(APP_THEMES).toEqual(['system', 'light', 'dark'])
    expect(DEFAULT_APP_THEME).toBe('system')

    expect(DOCUMENT_THEMES).toEqual(['clean', 'editorial', 'technical', 'modern', 'compact'])
    expect(DEFAULT_DOCUMENT_THEME).toBe('clean')
    for (const t of DOCUMENT_THEMES) expect(DOCUMENT_THEME_LABELS[t]).toBeTruthy()
    expect(DOCUMENT_THEME_TARGETS).toEqual(['pdf', 'html', 'epub'])

    expect(SLIDE_THEMES).toEqual(['light', 'slate', 'midnight', 'paper'])
    expect(DEFAULT_SLIDE_THEME).toBe('light')
    for (const t of SLIDE_THEMES) expect(SLIDE_THEME_LABELS[t]).toBeTruthy()
  })

  it('validates and normalizes untrusted theme values safely', () => {
    expect(isAppTheme('dark')).toBe(true)
    expect(isAppTheme('neon')).toBe(false)
    expect(isDocumentTheme('editorial')).toBe(true)
    expect(isDocumentTheme('invalid')).toBe(false)
    expect(isSlideTheme('slate')).toBe(true)
    expect(isSlideTheme(42)).toBe(false)

    expect(normalizeDocumentTheme('modern')).toBe('modern')
    expect(normalizeDocumentTheme('unknown')).toBe('clean')
    expect(normalizeDocumentTheme(undefined)).toBe('clean')

    expect(normalizeSlideTheme('midnight')).toBe('midnight')
    expect(normalizeSlideTheme('unknown')).toBe('light')
    expect(normalizeSlideTheme(null)).toBe('light')
  })
})

describe('document themes in HTML, PDF, and EPUB', () => {
  it('keeps clean theme backwards-compatible while styling distinct presets', () => {
    expect(documentThemeCss('clean')).toBe('')
    expect(documentThemeCss('editorial')).toMatch(/Georgia|serif/i)
    expect(documentThemeCss('technical')).toMatch(/border-bottom/i)
    expect(documentThemeCss('modern')).toMatch(/#4f46e5|#6366f1/i)
    expect(documentThemeCss('compact')).toMatch(/font-size/i)
  })

  it('applies documentTheme in renderDocumentShell, writeHtml, and PDF writer', async () => {
    const cleanHtml = renderDocumentShell(sampleDoc, { target: 'html', theme: 'clean' })
    const modernHtml = renderDocumentShell(sampleDoc, { target: 'html', theme: 'modern' })
    expect(modernHtml).not.toBe(cleanHtml)
    expect(modernHtml).toContain(documentThemeCss('modern'))

    const writtenHtml = (await writeHtml(sampleDoc, { documentTheme: 'editorial' })).toString('utf8')
    expect(writtenHtml).toContain(documentThemeCss('editorial'))

    let capturedPdfHtml = ''
    const pdfWriter = createPdfWriter(async (html) => {
      capturedPdfHtml = html
      return Buffer.from('%PDF-1.4')
    })
    await pdfWriter(sampleDoc, { documentTheme: 'technical' })
    expect(capturedPdfHtml).toContain(documentThemeCss('technical'))
  })

  it('does not inject prose theme rules over full-bleed lone-picture pages', () => {
    const picDoc: HubDocument = { html: '<p><img src="data:image/png;base64,AA==" alt="chart"></p>' }
    const html = renderDocumentShell(picDoc, { target: 'pdf', fillPage: true, theme: 'modern' })
    expect(html).not.toContain(documentThemeCss('modern'))
  })

  it('applies e-reader-safe theme overrides in writeEpub without forcing page background color', async () => {
    expect(epubThemeCss('clean')).toBe('')
    for (const t of DOCUMENT_THEMES) {
      const css = epubThemeCss(t)
      // E-readers own page background/foreground for night and sepia modes.
      expect(css).not.toMatch(/body\s*\{[^}]*background/i)
    }

    const buf = await writeEpub(sampleDoc, { theme: 'modern' })
    const zip = await JSZip.loadAsync(buf)
    const css = await zip.file('OEBPS/style.css')!.async('string')
    expect(css).toContain(epubThemeCss('modern'))
  })
})

describe('slide themes in reveal.js writer', () => {
  it('switches code highlighting to dark palette on dark slide themes and light on light ones', () => {
    for (const dark of ['slate', 'midnight'] as const) {
      const css = slideThemeCss(dark)
      expect(css).toContain('--r-background-color:')
      expect(codeCss(`${REVEAL_CSS}\n${css}`)).toContain(DARK_CODE_GROUND)
    }
    for (const light of ['light', 'paper'] as const) {
      const css = slideThemeCss(light)
      expect(codeCss(`${REVEAL_CSS}\n${css}`)).not.toContain(DARK_CODE_GROUND)
    }
  })

  it('embeds selected slide theme CSS and matching code palette in writeRevealJs output', async () => {
    const deckDark = (await writeRevealJs(sampleDoc, { slides: { splitOn: 'auto', theme: 'slate' } })).toString('utf8')
    expect(deckDark).toContain(slideThemeCss('slate'))
    expect(deckDark).toContain(DARK_CODE_GROUND)

    const deckPaper = (await writeRevealJs(sampleDoc, { slides: { splitOn: 'auto', theme: 'paper' } })).toString('utf8')
    expect(deckPaper).toContain(slideThemeCss('paper'))
    expect(deckPaper).not.toContain(DARK_CODE_GROUND)
  })
})
