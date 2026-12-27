import { describe, it, expect } from 'vitest'
import { parseArgs, checkFlagScope } from '../../src/cli/args'
import { cliConvertOptions } from '../../src/cli/options'
import { DEFAULT_SETTINGS } from '../../src/core/settings'

describe('CLI new feature flags', () => {
  it('parses metadata, ToC, CSS, PDF, EPUB, slide, naming, and scripting flags', () => {
    const parsed = parseArgs([
      'a.md',
      '--to',
      'pdf',
      '--title',
      'My Title',
      '--author',
      'Ada',
      '--lang',
      'fr',
      '--toc',
      '--toc-depth',
      '4',
      '--css',
      'custom.css',
      '--pages',
      '1-3, 5',
      '--rotate',
      '90',
      '--margin',
      '0.5',
      '--header-template',
      '{title} — {date}',
      '--footer-template',
      'Page {page} of {pages}',
      '--password',
      'secret',
      '--out-pattern',
      '{name}-{date}',
      '--quiet',
      '--json',
      '--watch',
    ])
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    expect(parsed.req.title).toBe('My Title')
    expect(parsed.req.author).toBe('Ada')
    expect(parsed.req.lang).toBe('fr')
    expect(parsed.req.toc).toBe(true)
    expect(parsed.req.tocDepth).toBe(4)
    expect(parsed.req.css).toBe('custom.css')
    expect(parsed.req.pages).toBe('1-3, 5')
    expect(parsed.req.rotate).toBe(90)
    expect(parsed.req.margin).toBe(0.5)
    expect(parsed.req.headerTemplate).toBe('{title} — {date}')
    expect(parsed.req.footerTemplate).toBe('Page {page} of {pages}')
    expect(parsed.req.password).toBe('secret')
    expect(parsed.req.outPattern).toBe('{name}-{date}')
    expect(parsed.req.quiet).toBe(true)
    expect(parsed.req.json).toBe(true)
    expect(parsed.req.watch).toBe(true)
  })

  it('parses EPUB split/cover and reveal.js transition/aspect flags', () => {
    const epub = parseArgs(['a.md', '--to', 'epub', '--epub-split', 'h2', '--no-cover'])
    expect(epub.kind).toBe('ok')
    if (epub.kind === 'ok') {
      expect(epub.req.epubSplit).toBe('h2')
      expect(epub.req.noCover).toBe(true)
    }

    const deck = parseArgs(['a.md', '--to', 'revealjs', '--slide-transition', 'fade', '--slide-aspect', '16:9'])
    expect(deck.kind).toBe('ok')
    if (deck.kind === 'ok') {
      expect(deck.req.slideTransition).toBe('fade')
      expect(deck.req.slideAspect).toBe('16:9')
    }
  })

  it('allows stdin (-) and stdout (--out -) for single-file conversions', () => {
    const parsed = parseArgs(['-', '--from', 'md', '--to', 'html', '--out', '-'])
    expect(parsed.kind).toBe('ok')
    if (parsed.kind === 'ok') {
      expect(parsed.req.inputs).toEqual(['-'])
      expect(parsed.req.out).toBe('-')
    }
  })

  it('validates invalid values for --rotate, --toc-depth, --margin, --slide-aspect', () => {
    expect(parseArgs(['a.md', '--to', 'pdf', '--rotate', '45']).kind).toBe('usage')
    expect(parseArgs(['a.md', '--to', 'pdf', '--toc-depth', '0']).kind).toBe('usage')
    expect(parseArgs(['a.md', '--to', 'pdf', '--margin', '-1']).kind).toBe('usage')
    expect(parseArgs(['a.md', '--to', 'revealjs', '--slide-aspect', '21:9']).kind).toBe('usage')
  })

  it('threads new flags into ConvertOptions via cliConvertOptions', () => {
    const parsed = parseArgs([
      'a.md',
      '--to',
      'epub',
      '--title',
      'T',
      '--author',
      'A',
      '--lang',
      'de',
      '--toc',
      '--toc-depth',
      '2',
      '--epub-split',
      'hr',
      '--no-cover',
    ])
    expect(parsed.kind).toBe('ok')
    if (parsed.kind !== 'ok') return
    const built = cliConvertOptions(DEFAULT_SETTINGS, parsed.req, () => true)
    expect(built.kind).toBe('ok')
    if (built.kind !== 'ok') return
    expect(built.options.metadata).toEqual({ title: 'T', author: 'A', language: 'de' })
    expect(built.options.toc).toBe(true)
    expect(built.options.tocDepth).toBe(2)
    expect(built.options.epub).toEqual({ splitOn: 'hr', includeCover: false })
  })

  it('enforces flag scope for --epub-split, --no-cover, --slide-transition, --slide-aspect', () => {
    expect(checkFlagScope(['--epub-split'], 'pdf', ['md'])).toMatch(/epub/)
    expect(checkFlagScope(['--no-cover'], 'pdf', ['md'])).toMatch(/epub/)
    expect(checkFlagScope(['--slide-transition'], 'pdf', ['md'])).toMatch(/revealjs/)
    expect(checkFlagScope(['--slide-aspect'], 'pdf', ['md'])).toMatch(/revealjs/)
  })
})
