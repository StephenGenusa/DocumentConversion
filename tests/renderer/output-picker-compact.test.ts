// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { OutputPicker } from '../../src/renderer/src/components/OutputPicker'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

const baseProps = {
  target: 'pdf' as const,
  onTargetChange: vi.fn(),
  onConvert: vi.fn(),
  onCopy: vi.fn(),
  onPreview: vi.fn(),
  busy: false,
  pdfOptions: { pageSize: 'Letter' as const, scale: 0.9, landscape: 'auto' as const, headerFooter: false },
  onPdfOptionsChange: vi.fn(),
  slideOptions: { splitOn: 'auto' as const, theme: 'light' as const },
  onSlideOptionsChange: vi.fn(),
  documentTheme: 'clean' as const,
  onDocumentThemeChange: vi.fn(),
  inputs: [{ source: 'md' as const }],
}

beforeEach(() => {
  vi.clearAllMocks()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

describe('OutputPicker compact mode', () => {
  it('renders the full expanded picker when compact is false or omitted', () => {
    act(() => root.render(createElement(OutputPicker, baseProps)))
    expect(host.querySelector('.output-picker--compact')).toBeNull()
    expect(host.querySelector('.chip-groups')).not.toBeNull()
    expect(host.querySelector('select[aria-label="Convert to format"]')).toBeNull()
    expect([...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-expanded') !== null)).toBeUndefined()
  })

  it('starts collapsed to a compact bar when compact is true, keeping format select and action buttons accessible', () => {
    const onTargetChange = vi.fn()
    const onConvert = vi.fn()
    const onCopy = vi.fn()
    const onPreview = vi.fn()

    act(() =>
      root.render(
        createElement(OutputPicker, {
          ...baseProps,
          target: 'html',
          compact: true,
          allowed: ['pdf', 'md', 'html'],
          onTargetChange,
          onConvert,
          onCopy,
          onPreview,
        }),
      ),
    )

    expect(host.querySelector('.output-picker--compact')).not.toBeNull()
    expect(host.querySelector('.chip-groups')).toBeNull()
    expect(host.querySelector('.pdf-options')).toBeNull()

    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Convert to format"]')
    expect(select).not.toBeNull()
    expect(select!.querySelectorAll('optgroup')).toHaveLength(3)
    expect(select!.querySelectorAll('option')).toHaveLength(15)
    expect(select!.value).toBe('html')
    expect(select!.querySelector<HTMLOptionElement>('option[value="docx"]')?.disabled).toBe(true)
    expect(select!.querySelector<HTMLOptionElement>('option[value="pdf"]')?.disabled).toBe(false)

    act(() => {
      select!.value = 'pdf'
      select!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onTargetChange).toHaveBeenCalledWith('pdf')

    const findBtn = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))
    act(() => findBtn('Preview')!.click())
    act(() => findBtn('Convert to clipboard')!.click())
    act(() => findBtn('Convert & Save')!.click())
    expect(onPreview).toHaveBeenCalledTimes(1)
    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(onConvert).toHaveBeenCalledTimes(1)
  })

  it('hides Preview for non-previewable targets and hides Convert to clipboard when copyHidden or non-clipboard target', () => {
    act(() =>
      root.render(
        createElement(OutputPicker, {
          ...baseProps,
          compact: true,
          target: 'docx',
          copyHidden: true,
        }),
      ),
    )
    const labels = [...host.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '')
    expect(labels).not.toContain('Preview')
    expect(labels).not.toContain('Convert to clipboard')
    expect(labels).toContain('Convert & Save')
  })

  it('expands full options on click and collapses again, resetting when leaving compact mode', () => {
    act(() => root.render(createElement(OutputPicker, { ...baseProps, compact: true })))

    const expandBtn = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-expanded') === 'false')
    expect(expandBtn).toBeDefined()
    act(() => expandBtn!.click())

    expect(host.querySelector('.output-picker--compact')).toBeNull()
    expect(host.querySelector('.chip-groups')).not.toBeNull()
    expect(host.querySelector('.pdf-options')).not.toBeNull()

    const collapseBtn = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-expanded') === 'true')
    expect(collapseBtn).toBeDefined()
    act(() => collapseBtn!.click())

    expect(host.querySelector('.output-picker--compact')).not.toBeNull()
    expect(host.querySelector('.chip-groups')).toBeNull()

    // Expand again, leave compact mode, then re-enter compact mode -> should start collapsed again.
    const expandAgain = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-expanded') === 'false')
    act(() => expandAgain!.click())
    expect(host.querySelector('.chip-groups')).not.toBeNull()

    act(() => root.render(createElement(OutputPicker, { ...baseProps, compact: false })))
    expect(host.querySelector('.chip-groups')).not.toBeNull()

    act(() => root.render(createElement(OutputPicker, { ...baseProps, compact: true })))
    expect(host.querySelector('.output-picker--compact')).not.toBeNull()
    expect(host.querySelector('.chip-groups')).toBeNull()
  })
})
