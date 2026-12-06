// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import { EDITOR_EXTENSIONS } from '../../src/renderer/src/lib/editor-extensions'
import { getFindState } from '../../src/renderer/src/lib/find-and-replace'
import { configureBlockViews } from '../../src/renderer/src/lib/block-views'

let editor: Editor

function makeEditor(html: string): Editor {
  editor?.destroy()
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: EDITOR_EXTENSIONS,
    content: html,
  })
  return editor
}

beforeEach(() => {
  configureBlockViews({ watch: () => () => {} })
})

afterEach(() => {
  editor?.destroy()
  document.body.replaceChildren()
  configureBlockViews()
})

describe('FindAndReplace extension', () => {
  it('finds matches across blocks and inline marks without altering HTML output', () => {
    const html = '<p>Hello <strong>wor</strong>ld</p><p>Another World here.</p>'
    makeEditor(html)
    editor.commands.setSearchQuery({ searchTerm: 'world' })
    const st = getFindState(editor)
    expect(st.results).toHaveLength(2)
    expect(st.activeIndex).toBe(0)
    // Decorations appear in the DOM, never in getHTML().
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(3) // split across <strong> + text + 2nd match
    expect(editor.view.dom.querySelectorAll('.find-match--active').length).toBeGreaterThan(0)
    expect(editor.getHTML()).toBe(html)
  })

  it('never bridges matches across inline atoms', () => {
    makeEditor('<p>foo<sup data-fn="1">1</sup>bar and foobar</p><ol><li data-fn="1"><p>note</p></li></ol>')
    editor.commands.setSearchQuery({ searchTerm: 'foobar' })
    const st = getFindState(editor)
    expect(st.results).toHaveLength(1)
    expect(editor.state.doc.textBetween(st.results[0].from, st.results[0].to)).toBe('foobar')
  })

  it('supports case-sensitive, whole-word (including Unicode), and regex search', () => {
    makeEditor('<p>Cat cat scatter café cafés</p>')
    editor.commands.setSearchQuery({ searchTerm: 'Cat', caseSensitive: true })
    expect(getFindState(editor).results).toHaveLength(1)

    editor.commands.setSearchQuery({ searchTerm: 'cat', caseSensitive: false, wholeWord: true })
    expect(getFindState(editor).results).toHaveLength(2)

    editor.commands.setSearchQuery({ searchTerm: 'café', caseSensitive: false, wholeWord: true })
    expect(getFindState(editor).results).toHaveLength(1)

    editor.commands.setSearchQuery({ searchTerm: 'c\\w+t', wholeWord: false, regex: true })
    expect(getFindState(editor).results).toHaveLength(3) // Cat, cat, cat inside scatter

    // Invalid regex reports an error without throwing.
    editor.commands.setSearchQuery({ searchTerm: '[unclosed', regex: true })
    expect(getFindState(editor).regexError).toBeTruthy()
    expect(getFindState(editor).results).toHaveLength(0)

    // Zero-length regex patterns never infinite-loop.
    editor.commands.setSearchQuery({ searchTerm: 'a*', regex: true })
    expect(getFindState(editor).regexError).toBeNull()
    expect(getFindState(editor).results.length).toBeGreaterThan(0)
  })

  it('wraps around with findNext and findPrevious and moves the selection', () => {
    makeEditor('<p>one two one three one</p>')
    editor.commands.setSearchQuery({ searchTerm: 'one' })
    expect(getFindState(editor).activeIndex).toBe(0)

    editor.commands.findNext()
    expect(getFindState(editor).activeIndex).toBe(1)
    editor.commands.findNext()
    expect(getFindState(editor).activeIndex).toBe(2)
    editor.commands.findNext()
    expect(getFindState(editor).activeIndex).toBe(0)

    editor.commands.findPrevious()
    expect(getFindState(editor).activeIndex).toBe(2)
    const active = getFindState(editor).results[2]
    expect(editor.state.selection.from).toBe(active.from)
    expect(editor.state.selection.to).toBe(active.to)
  })

  it('replaces the active match, preserves marks, and advances past self-containing replacements', () => {
    makeEditor('<p><strong>foo</strong> and foo</p>')
    editor.commands.setSearchQuery({ searchTerm: 'foo', replaceTerm: 'foobar' })
    expect(getFindState(editor).results).toHaveLength(2)
    expect(getFindState(editor).activeIndex).toBe(0)

    editor.commands.replaceCurrent()
    expect(editor.getHTML()).toBe('<p><strong>foobar</strong> and foo</p>')
    // Should advance to the second "foo", not stay stuck on "foo" inside "foobar".
    const st = getFindState(editor)
    expect(st.results).toHaveLength(2)
    expect(st.activeIndex).toBe(1)

    // Empty replacement deletes the match cleanly.
    editor.commands.setReplaceTerm('')
    editor.commands.replaceCurrent()
    expect(editor.getHTML()).toBe('<p><strong>foobar</strong> and </p>')
  })

  it('supports capture groups in regex replace and keeps $ literal in plain replace', () => {
    makeEditor('<p>item-1 item-2</p>')
    editor.commands.setSearchQuery({ searchTerm: 'item-(\\d+)', replaceTerm: '#$1', regex: true })
    editor.commands.replaceAll()
    expect(editor.getHTML()).toBe('<p>#1 #2</p>')

    makeEditor('<p>price: X</p>')
    editor.commands.setSearchQuery({ searchTerm: 'X', replaceTerm: '$100', regex: false })
    editor.commands.replaceCurrent()
    expect(editor.getHTML()).toBe('<p>price: $100</p>')
  })

  it('replaceAll runs in one undoable transaction without leaking storedMarks', () => {
    makeEditor('<p>alpha beta alpha</p>')
    editor.commands.setTextSelection(1)
    editor.commands.toggleBold() // sets storedMarks = [bold]
    editor.commands.setSearchQuery({ searchTerm: 'alpha', replaceTerm: 'gamma' })
    editor.commands.replaceAll()
    expect(editor.getHTML()).toBe('<p>gamma beta gamma</p>')
    expect(getFindState(editor).results).toHaveLength(0)

    editor.commands.undo()
    expect(editor.getHTML()).toBe('<p>alpha beta alpha</p>')
  })

  it('recomputes matches on document edits and preserves toggle options on clearSearch', () => {
    makeEditor('<p>hello</p>')
    editor.commands.setSearchQuery({ searchTerm: 'hello', caseSensitive: true, wholeWord: true })
    expect(getFindState(editor).results).toHaveLength(1)

    editor.commands.insertContentAt(6, ' hello')
    expect(getFindState(editor).results).toHaveLength(2)

    editor.commands.clearSearch()
    const st = getFindState(editor)
    expect(st.searchTerm).toBe('')
    expect(st.results).toHaveLength(0)
    expect(st.caseSensitive).toBe(true)
    expect(st.wholeWord).toBe(true)
  })
})
