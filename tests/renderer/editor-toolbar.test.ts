// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { EDITOR_EXTENSIONS } from '../../src/renderer/src/lib/editor-extensions'
import { EditorToolbar } from '../../src/renderer/src/components/EditorToolbar'
import { configureBlockViews } from '../../src/renderer/src/lib/block-views'

/** The Formula and Diagram menus (spec B13), in the real toolbar. */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let editor: Editor
let root: Root
let bar: HTMLElement

beforeEach(() => {
  configureBlockViews({ watch: () => () => {} })
  editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: EDITOR_EXTENSIONS, content: '<p>Intro.</p>' })
  bar = document.body.appendChild(document.createElement('div'))
  root = createRoot(bar)
})
afterEach(() => {
  act(() => root.unmount())
  editor.destroy()
  document.body.replaceChildren()
  configureBlockViews()
})

const mount = (sourceFormat?: string): void => {
  act(() => root.render(createElement(EditorToolbar, { editor, sourceFormat })))
}
const button = (label: string): HTMLButtonElement | null => bar.querySelector(`button[aria-label="${label}"]`)
const item = (text: string): HTMLButtonElement =>
  [...bar.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(text))!

describe('the Formula and Diagram menus', () => {
  it('open on click, list their inserts, and insert what is chosen', () => {
    mount('md')
    const diagram = button('Diagram')!
    expect(diagram.getAttribute('aria-haspopup')).toBe('menu')
    expect(diagram.getAttribute('aria-expanded')).toBe('false')
    act(() => diagram.click())
    expect(diagram.getAttribute('aria-expanded')).toBe('true')
    expect([...bar.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(['Mermaid diagram', 'Graphviz diagram'])
    act(() => item('Mermaid').click())
    expect(bar.querySelector('[role="menu"]')).toBeNull()
    expect(editor.getHTML()).toContain('<pre><code class="language-mermaid">flowchart LR')

    act(() => button('Formula')!.click())
    expect(item('Inline formula').textContent).toMatch(/Ctrl\+Shift\+M|⌘⇧M/)
    act(() => item('Formula block').click())
    expect(editor.state.doc.toString()).toContain('mathBlock')
  })

  it('closes on Escape and gives focus back to its button', () => {
    mount()
    const formula = button('Formula')!
    act(() => formula.click())
    const list = bar.querySelector('[role="menu"]')!
    act(() => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(bar.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(formula)
  })

  it('are not offered for a code listing', () => {
    mount('code')
    expect(button('Formula')).toBeNull()
    expect(button('Diagram')).toBeNull()
    expect(button('Insert footnote')).not.toBeNull()
  })

  it('renders Insert image as a compact icon button instead of a wide text button', () => {
    mount('md')
    const imgBtn = button('Insert image')
    expect(imgBtn).not.toBeNull()
    expect(imgBtn!.classList.contains('btn--icon')).toBe(true)
    expect(imgBtn!.querySelector('svg')).not.toBeNull()
  })
})

describe('the Highlight button and Mod-Shift-H', () => {
  it('highlight the selection, show it pressed, and take it off again', () => {
    mount()
    const highlight = button('Highlight')!
    expect(highlight.title).toMatch(/Ctrl\+Shift\+H|⌘⇧H/)
    expect(highlight.getAttribute('aria-pressed')).toBe('false')
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 6 })
    })
    act(() => highlight.click())
    expect(editor.getHTML()).toBe('<p><mark>Intro</mark>.</p>')
    expect(highlight.getAttribute('aria-pressed')).toBe('true')
    act(() => highlight.click())
    expect(editor.getHTML()).toBe('<p>Intro.</p>')
  })

  it('answer the shortcut, and keep a highlight of its own color', () => {
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 6 })
    })
    const shortcut = (): void => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'H', code: 'KeyH', keyCode: 72, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true } as KeyboardEventInit),
      )
    }
    act(shortcut)
    expect(editor.getHTML()).toBe('<p><mark>Intro</mark>.</p>')
    act(shortcut)
    expect(editor.getHTML()).toBe('<p>Intro.</p>')
    editor.commands.setContent('<p><mark style="background-color:#00FF00">Go</mark></p>')
    expect(editor.getJSON().content?.[0].content?.[0].marks).toEqual([{ type: 'highlight', attrs: { color: '00FF00' } }])
  })
})

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Find & Replace bar and keyboard shortcuts', () => {
  it('opens Find on Ctrl+F seeded from selection, navigates with Enter/Ctrl+G/F3, and closes on Escape', () => {
    editor.commands.setContent('<p>alpha beta alpha gamma alpha</p>')
    mount()
    act(() => editor.commands.setTextSelection({ from: 1, to: 6 }))

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const findInput = bar.querySelector<HTMLInputElement>('input[aria-label="Find"]')!
    expect(findInput).not.toBeNull()
    expect(findInput.value).toBe('alpha')
    expect(bar.querySelector('.clip-pane__find-count')?.textContent).toBe('1 / 3')

    act(() => {
      findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('.clip-pane__find-count')?.textContent).toBe('2 / 3')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('.clip-pane__find-count')?.textContent).toBe('3 / 3')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('.clip-pane__find-count')?.textContent).toBe('2 / 3')

    act(() => {
      findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('[role="search"]')).toBeNull()
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0)
  })

  it('opens Find & Replace on Ctrl+R and Ctrl+H and replaces single and all matches', () => {
    editor.commands.setContent('<p>cat sat on cat mat</p>')
    mount()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const findInput = bar.querySelector<HTMLInputElement>('input[aria-label="Find"]')!
    const replaceInput = bar.querySelector<HTMLInputElement>('input[aria-label="Replace"]')!
    expect(findInput).not.toBeNull()
    expect(replaceInput).not.toBeNull()

    act(() => setInputValue(findInput, 'cat'))
    act(() => setInputValue(replaceInput, 'dog'))
    expect(bar.querySelector('.clip-pane__find-count')?.textContent).toBe('1 / 2')

    act(() => {
      replaceInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(editor.getHTML()).toBe('<p>dog sat on cat mat</p>')

    // Ctrl+H also opens replace row after closing.
    act(() => {
      replaceInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const replace2 = bar.querySelector<HTMLInputElement>('input[aria-label="Replace"]')!
    expect(replace2).not.toBeNull()
    act(() => setInputValue(replace2, 'fox'))
    act(() => {
      replace2.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }),
      )
    })
    expect(editor.getHTML()).toBe('<p>dog sat on fox mat</p>')
  })

  it('opens Link on Ctrl+K, clears formatting on Ctrl+\\, and toggles strike on Ctrl+Shift+X', () => {
    editor.commands.setContent('<h2><strong>Styled</strong></h2><p>Body</p>')
    mount()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const linkInput = bar.querySelector<HTMLInputElement>('input[aria-label="Link address"]')!
    expect(linkInput).not.toBeNull()
    act(() => {
      linkInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('input[aria-label="Link address"]')).toBeNull()

    act(() => editor.commands.setTextSelection({ from: 1, to: 7 }))
    act(() => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: '\\', code: 'Backslash', keyCode: 220, ctrlKey: true, bubbles: true, cancelable: true } as KeyboardEventInit),
      )
    })
    expect(editor.getHTML()).toBe('<p>Styled</p><p>Body</p>')

    act(() => editor.commands.setTextSelection({ from: 1, to: 7 }))
    act(() => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'X', code: 'KeyX', keyCode: 88, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true } as KeyboardEventInit),
      )
    })
    expect(editor.getHTML()).toBe('<p><s>Styled</s></p><p>Body</p>')
  })

  it('ignores shortcuts while a modal dialog is open', () => {
    mount()
    const dlg = document.body.appendChild(document.createElement('dialog'))
    dlg.setAttribute('open', '')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(bar.querySelector('[role="search"]')).toBeNull()
  })
})
