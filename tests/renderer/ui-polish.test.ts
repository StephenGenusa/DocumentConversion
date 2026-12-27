// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DropZone } from '../../src/renderer/src/components/DropZone'
import { OutputPicker } from '../../src/renderer/src/components/OutputPicker'
import { applyAppTheme, nextAppTheme, themeButtonLabel } from '../../src/renderer/src/lib/theme'
import type { Intake } from '../../src/renderer/src/lib/intake-types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    openAbout: vi.fn(),
    openSample: vi.fn(async () => {}),
  }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  document.documentElement.removeAttribute('data-theme')
})

describe('app theme helper', () => {
  it('applies data-theme attribute to documentElement and cycles cleanly', () => {
    applyAppTheme('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    applyAppTheme('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    applyAppTheme('system')
    expect(document.documentElement.getAttribute('data-theme')).toBe('system')

    expect(nextAppTheme('system')).toBe('dark')
    expect(nextAppTheme('dark')).toBe('light')
    expect(nextAppTheme('light')).toBe('system')

    expect(themeButtonLabel('system')).toMatch(/system/i)
    expect(themeButtonLabel('dark')).toMatch(/dark/i)
    expect(themeButtonLabel('light')).toMatch(/light/i)
  })
})

describe('DropZone visual polish', () => {
  it('renders an inline SVG hero icon instead of a raw emoji and puts the format list in a collapsible disclosure', () => {
    act(() => root.render(createElement(DropZone, { intake: {} as Intake, notice: null, onOpenSettings: () => {} })))
    const iconWrap = host.querySelector('.dropzone__icon')!
    expect(iconWrap.querySelector('svg')).not.toBeNull()
    expect(iconWrap.textContent).not.toContain('📄')
    const details = host.querySelector('details.dropzone__formats')
    expect(details).not.toBeNull()
    expect(details!.querySelector('summary')?.textContent).toMatch(/31.*formats/i)
  })
})

describe('OutputPicker grouping and theme controls', () => {
  const baseProps = {
    target: 'pdf' as const,
    onTargetChange: vi.fn(),
    onConvert: vi.fn(),
    onCopy: vi.fn(),
    busy: false,
    pdfOptions: { pageSize: 'Letter' as const, scale: 0.9, landscape: 'auto' as const, headerFooter: false },
    onPdfOptionsChange: vi.fn(),
    slideOptions: { splitOn: 'auto' as const, theme: 'light' as const },
    onSlideOptionsChange: vi.fn(),
    documentTheme: 'clean' as const,
    onDocumentThemeChange: vi.fn(),
    inputs: [{ source: 'md' as const }],
  }

  it('organizes target formats into labeled groups with SVG icons', () => {
    act(() => root.render(createElement(OutputPicker, baseProps)))
    const groups = [...host.querySelectorAll('.chip-group__label')].map((el) => el.textContent)
    expect(groups).toEqual(['Documents', 'Books & slides', 'Images & tables'])
    const chips = [...host.querySelectorAll('.chip')]
    expect(chips).toHaveLength(15)
    for (const chip of chips) expect(chip.querySelector('svg')).not.toBeNull()
  })

  it('shows Document style selector for PDF, HTML, and EPUB and fires callback on change', () => {
    const onDocumentThemeChange = vi.fn()
    act(() => root.render(createElement(OutputPicker, { ...baseProps, target: 'html', onDocumentThemeChange })))
    const styleSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Document style"]')
    expect(styleSelect).not.toBeNull()
    expect(styleSelect!.value).toBe('clean')
    act(() => {
      styleSelect!.value = 'modern'
      styleSelect!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onDocumentThemeChange).toHaveBeenCalledWith('modern')

    act(() => root.render(createElement(OutputPicker, { ...baseProps, target: 'docx', onDocumentThemeChange })))
    expect(host.querySelector('select[aria-label="Document style"]')).toBeNull()
  })

  it('shows Slide theme selector for revealjs target and updates slideOptions.theme', () => {
    const onSlideOptionsChange = vi.fn()
    act(() => root.render(createElement(OutputPicker, { ...baseProps, target: 'revealjs', onSlideOptionsChange })))
    const slideTheme = host.querySelector<HTMLSelectElement>('select[aria-label="Slide theme"]')
    expect(slideTheme).not.toBeNull()
    expect(slideTheme!.value).toBe('light')
    act(() => {
      slideTheme!.value = 'slate'
      slideTheme!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onSlideOptionsChange).toHaveBeenCalledWith({ splitOn: 'auto', theme: 'slate' })
  })
})
