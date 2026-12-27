// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ResultView } from '../../src/renderer/src/components/ResultView'
import { PreviewModal } from '../../src/renderer/src/components/PreviewModal'
import { OutputPicker } from '../../src/renderer/src/components/OutputPicker'
import { DropZone } from '../../src/renderer/src/components/DropZone'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    openPath: vi.fn(),
    reveal: vi.fn(),
    openAbout: vi.fn(),
    openSample: vi.fn(),
    listRecent: vi.fn().mockResolvedValue([]),
    clearRecent: vi.fn().mockResolvedValue(undefined),
    openRecent: vi.fn().mockResolvedValue(null),
  }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

describe('ResultView password retry prompt', () => {
  it('renders a password input and invokes onPasswordRetry on submit for encrypted PDFs', () => {
    const onPasswordRetry = vi.fn()
    act(() =>
      root.render(
        createElement(ResultView, {
          result: { status: 'error', code: 'password-required', message: 'Password required' },
          onDone: vi.fn(),
          onPasswordRetry,
        }),
      ),
    )
    const input = host.querySelector('input[type="password"]') as HTMLInputElement
    expect(input).not.toBeNull()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'secret123')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const form = host.querySelector('form')!
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(onPasswordRetry).toHaveBeenCalledWith('secret123')
  })
})

describe('PreviewModal', () => {
  it('renders text previews inside a pre element and closes on Close button', () => {
    const onClose = vi.fn()
    act(() =>
      root.render(
        createElement(PreviewModal, {
          preview: { kind: 'text', data: '# Hello Preview\n\nBody text.' },
          title: 'notes.md',
          onClose,
        }),
      ),
    )
    expect(host.querySelector('pre')?.textContent).toContain('# Hello Preview')
    const closeBtn = host.querySelector('button[aria-label="Close preview"]') as HTMLButtonElement
    act(() => closeBtn.click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders PDF page previews as CSP-safe data-URL images with no blob iframe', () => {
    const fakePng = 'data:image/png;base64,iVBORw0KGgo='
    act(() =>
      root.render(
        createElement(PreviewModal, {
          preview: { kind: 'pages', pages: [fakePng, fakePng], totalPages: 5 },
          title: 'doc.pdf',
          onClose: vi.fn(),
        }),
      ),
    )
    expect(host.querySelector('iframe')).toBeNull()
    const imgs = [...host.querySelectorAll('img')]
    expect(imgs).toHaveLength(2)
    expect(imgs[0].getAttribute('src')).toBe(fakePng)
    expect(host.textContent).toContain('Showing first 2 of 5 pages')
  })

  it('renders HTML previews inside a fully sandboxed iframe without allow-scripts', () => {
    act(() =>
      root.render(
        createElement(PreviewModal, {
          preview: { kind: 'html', data: '<h1>Hello</h1>' },
          title: 'doc.html',
          onClose: vi.fn(),
        }),
      ),
    )
    const iframe = host.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('sandbox')).toBe('')
    expect(iframe?.getAttribute('srcdoc')).toContain('<h1>Hello</h1>')
  })
})

describe('OutputPicker new targets and controls', () => {
  it('shows ODT, PNG, and JPG chips plus Preview button and EPUB/slide options', () => {
    const onPreview = vi.fn()
    act(() =>
      root.render(
        createElement(OutputPicker, {
          target: 'epub',
          onTargetChange: vi.fn(),
          onConvert: vi.fn(),
          onCopy: vi.fn(),
          onPreview,
          busy: false,
          pdfOptions: { scale: 0.9, pageSize: 'Letter', landscape: 'auto', headerFooter: false },
          onPdfOptionsChange: vi.fn(),
          slideOptions: { splitOn: 'auto', theme: 'light' },
          onSlideOptionsChange: vi.fn(),
          epubOptions: { splitOn: 'auto', includeCover: true },
          onEpubOptionsChange: vi.fn(),
        }),
      ),
    )
    expect(host.textContent).toContain('ODT')
    expect(host.textContent).toContain('PNG')
    expect(host.textContent).toContain('JPG')
    expect(host.textContent).toContain('Chapters')
    expect(host.textContent).toContain('Include cover')
    const previewBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Preview')
    expect(previewBtn).toBeDefined()
    act(() => previewBtn!.click())
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('shows CSV table selector when tableCount > 1', () => {
    act(() =>
      root.render(
        createElement(OutputPicker, {
          target: 'csv',
          onTargetChange: vi.fn(),
          onConvert: vi.fn(),
          onCopy: vi.fn(),
          busy: false,
          pdfOptions: { scale: 0.9, pageSize: 'Letter', landscape: 'auto', headerFooter: false },
          onPdfOptionsChange: vi.fn(),
          slideOptions: { splitOn: 'auto', theme: 'light' },
          onSlideOptionsChange: vi.fn(),
          tableCount: 3,
          selectedTable: 0,
          onSelectedTableChange: vi.fn(),
        }),
      ),
    )
    expect(host.textContent).toContain('All tables (3)')
    expect(host.textContent).toContain('Table 2')
  })
})

describe('DropZone recent files', () => {
  it('displays recent files when provided and allows clearing them', () => {
    const onOpenRecent = vi.fn()
    const onClearRecent = vi.fn()
    act(() =>
      root.render(
        createElement(DropZone, {
          intake: {
            openDialog: vi.fn(),
            pasteFromClipboard: vi.fn(),
            onDrop: vi.fn(),
            onPaste: vi.fn(),
            submitUrl: vi.fn(),
            acceptOpened: vi.fn(),
          },
          notice: null,
          recentFiles: [{ path: '/tmp/report.md', name: 'report.md', openedAt: 1 }],
          onOpenRecent,
          onClearRecent,
        }),
      ),
    )
    expect(host.textContent).toContain('report.md')
    expect(host.textContent).toContain('15 outputs')
    const clearBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear')
    act(() => clearBtn!.click())
    expect(onClearRecent).toHaveBeenCalledTimes(1)
  })
})
