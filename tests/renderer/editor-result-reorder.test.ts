// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { computeDocStats, formatDocStats } from '../../src/renderer/src/lib/doc-stats'
import { formatBytes, outputMeta } from '../../src/core/output-meta'
import { reorderItems } from '../../src/renderer/src/lib/reorder'
import { ResultView } from '../../src/renderer/src/components/ResultView'
import { BatchResults } from '../../src/renderer/src/components/BatchResults'
import { InputCard } from '../../src/renderer/src/components/InputCard'
import { InputList } from '../../src/renderer/src/components/InputList'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    openPath: vi.fn(),
    reveal: vi.fn(),
  }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

describe('editor document telemetry (doc-stats)', () => {
  it('counts words, chars, reading time, tables, diagrams, formulas, and images from hub HTML', () => {
    const html =
      '<h1>Title Here</h1>' +
      '<p>Hello world with <span class="math-inline">x^2</span> and another word.</p>' +
      '<pre><code class="language-mermaid">graph TD; A-->B</code></pre>' +
      '<pre><code class="language-dot">digraph { a -> b }</code></pre>' +
      '<pre><code class="language-math">E = mc^2</code></pre>' +
      '<table><tr><th>A</th></tr><tr><td>1</td></tr></table>' +
      '<p><img src="data:image/png;base64,AA==" alt="fig"></p>'
    const stats = computeDocStats(html)
    expect(stats.words).toBeGreaterThanOrEqual(8)
    expect(stats.chars).toBeGreaterThan(20)
    expect(stats.readingMinutes).toBe(1)
    expect(stats.diagrams).toBe(2)
    expect(stats.formulas).toBe(2)
    expect(stats.tables).toBe(1)
    expect(stats.images).toBe(1)

    const formatted = formatDocStats(stats)
    expect(formatted).toContain('2 diagrams')
    expect(formatted).toContain('2 formulas')
    expect(formatted).toContain('1 table')
    expect(formatted).toContain('1 image')
  })

  it('omits zero counts for rich elements and handles empty documents', () => {
    const empty = computeDocStats('')
    expect(empty).toEqual({ words: 0, chars: 0, readingMinutes: 0, tables: 0, diagrams: 0, formulas: 0, images: 0 })
    expect(formatDocStats(empty)).toEqual(['0 words'])

    const prose = computeDocStats('<p>One two three four five.</p>')
    expect(formatDocStats(prose)).toEqual(['5 words', '1 min read'])
  })
})

describe('output metadata and byte formatting', () => {
  it('formats byte counts clearly across units', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(153600)).toBe('150 KB')
    expect(formatBytes(2_621_440)).toBe('2.5 MB')
  })

  it('extracts total bytes, PDF page count, and reveal.js slide count', () => {
    const pdfStub = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Type /Pages /Count 4 >> endobj\n2 0 obj << /Type /Page >> endobj\n',
      'latin1',
    )
    expect(outputMeta('pdf', [{ suffix: '', bytes: pdfStub }])).toEqual({
      bytes: pdfStub.length,
      pages: 4,
    })

    const deck = Buffer.from(
      '<html><body><div class="reveal"><div class="slides"><section>1</section><section>2</section><section>3</section></div></div></body></html>',
      'utf8',
    )
    expect(outputMeta('revealjs', [{ suffix: '', bytes: deck }])).toEqual({
      bytes: deck.length,
      slides: 3,
    })

    const parts = [
      { suffix: '', bytes: Buffer.alloc(1200) },
      { suffix: '.table-2', bytes: Buffer.alloc(800) },
    ]
    expect(outputMeta('csv', parts)).toEqual({ bytes: 2000 })
  })
})

describe('ResultView and BatchResults polish', () => {
  it('renders SVG status icons (no raw emojis) and output metadata badges in ResultView', () => {
    act(() =>
      root.render(
        createElement(ResultView, {
          result: {
            status: 'saved',
            path: '/tmp/report.pdf',
            bytes: 290_816,
            pages: 4,
            advice: 'Try landscape',
          },
          onDone: vi.fn(),
        }),
      ),
    )
    expect(host.textContent).not.toMatch(/[✅📋⚠️⏹️💡]/)
    expect(host.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2)
    expect(host.textContent).toContain('284 KB')
    expect(host.textContent).toContain('4 pages')
  })

  it('labels the scanned-PDF OCR retry button with the active OCR language', () => {
    const onOcrRetry = vi.fn()
    act(() =>
      root.render(
        createElement(ResultView, {
          result: { status: 'error', code: 'scanned-pdf', message: 'No text layer' },
          ocrLanguage: 'deu',
          onDone: vi.fn(),
          onOcrRetry,
        }),
      ),
    )
    expect(host.textContent).toContain('Run OCR (German)')

    act(() =>
      root.render(
        createElement(ResultView, {
          result: { status: 'error', code: 'scanned-pdf', message: 'No text layer' },
          onDone: vi.fn(),
          onOcrRetry,
        }),
      ),
    )
    expect(host.textContent).toContain('Run OCR (English)')

    act(() =>
      root.render(
        createElement(ResultView, {
          result: { status: 'error', code: 'scanned-pdf', message: 'No text layer' },
          ocrLanguage: 'not-a-lang',
          onDone: vi.fn(),
          onOcrRetry,
        }),
      ),
    )
    expect(host.textContent).toContain('Run OCR (English)')
  })

  it('labels the InputCard OCR tooltip with the selected OCR language', () => {
    act(() =>
      root.render(
        createElement(InputCard, {
          filename: 'scan.png',
          source: 'image',
          imageMode: 'embed',
          ocrLanguage: 'fra',
          onSourceChange: vi.fn(),
          onReset: vi.fn(),
          onImageModeChange: vi.fn(),
          onOcrLanguageChange: vi.fn(),
        }),
      ),
    )
    const ocrBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('OCR to text'))
    expect(ocrBtn?.getAttribute('title')).toBe('Recognize the text in the image (French)')

    act(() =>
      root.render(
        createElement(InputCard, {
          filename: 'scan.png',
          source: 'image',
          imageMode: 'embed',
          onSourceChange: vi.fn(),
          onReset: vi.fn(),
          onImageModeChange: vi.fn(),
          onOcrLanguageChange: vi.fn(),
        }),
      ),
    )
    const defaultOcrBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('OCR to text'))
    expect(defaultOcrBtn?.getAttribute('title')).toBe('Recognize the text in the image (English)')
  })

  it('renders SVG icons and per-file + total sizes in BatchResults', () => {
    act(() =>
      root.render(
        createElement(BatchResults, {
          outDir: '/tmp/out',
          rows: [
            { filename: 'a.md', status: 'saved', path: '/tmp/out/a.pdf', bytes: 10_240 },
            { filename: 'b.md', status: 'error', message: 'failed' },
            { filename: 'c.md', status: 'canceled' },
          ],
          onRetry: vi.fn(),
          onDone: vi.fn(),
        }),
      ),
    )
    expect(host.textContent).not.toMatch(/[✅📋⚠️⏹️💡]/)
    expect(host.querySelectorAll('svg').length).toBeGreaterThanOrEqual(3)
    expect(host.textContent).toContain('10.0 KB')
  })
})

describe('drag-to-reorder in InputList', () => {
  it('reorders items purely without mutating input array', () => {
    const src = ['a', 'b', 'c', 'd']
    expect(reorderItems(src, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(reorderItems(src, 3, 1)).toEqual(['a', 'd', 'b', 'c'])
    expect(reorderItems(src, 1, 1)).toEqual(['a', 'b', 'c', 'd'])
    expect(src).toEqual(['a', 'b', 'c', 'd'])
  })

  it('renders drag handles and triggers onReorder on row drag-and-drop', () => {
    const onReorder = vi.fn()
    act(() =>
      root.render(
        createElement(InputList, {
          items: [
            { id: '1', label: 'first.md', filename: 'first.md', source: 'md', imageMode: 'embed' },
            { id: '2', label: 'second.md', filename: 'second.md', source: 'md', imageMode: 'embed' },
            { id: '3', label: 'third.md', filename: 'third.md', source: 'md', imageMode: 'embed' },
          ],
          mode: 'merge',
          headings: true,
          onModeChange: vi.fn(),
          onHeadingsChange: vi.fn(),
          onMove: vi.fn(),
          onReorder,
          onRemove: vi.fn(),
          onEdit: vi.fn(),
          onImageModeChange: vi.fn(),
          onAddFile: vi.fn(),
          onAddClipboard: vi.fn(),
          onClear: vi.fn(),
        }),
      ),
    )
    const rows = [...host.querySelectorAll<HTMLLIElement>('.input-list__row')]
    expect(rows).toHaveLength(3)
    expect(rows[0].getAttribute('draggable')).toBe('true')
    expect(rows[0].querySelector('.input-list__handle svg')).not.toBeNull()

    act(() => {
      rows[0].dispatchEvent(new Event('dragstart', { bubbles: true }))
    })
    act(() => {
      rows[2].dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
    })
    act(() => {
      rows[2].dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
    })
    expect(onReorder).toHaveBeenCalledWith(0, 2)
  })
})
