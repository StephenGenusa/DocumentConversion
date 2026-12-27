import { useEffect, useState, type MutableRefObject } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { EDITOR_EXTENSIONS } from '../lib/editor-extensions'
import { clearlyMarkdown, shouldUseHtmlFlavor } from '../../../core/paste-flavors'
import { focusAtStart } from '../lib/block-views'
import { computeDocStats, formatDocStats } from '../lib/doc-stats'
import { EditorToolbar } from './EditorToolbar'
import type { LiveEdit } from '../lib/items'

/**
 * Formatted preview/edit pane for input that arrives as HTML rather than as a
 * file: rich clipboard content, a fetched web page, and pasted markdown or
 * plain text rendered by its own reader. Receives ONLY sanitized HTML — raw
 * markup must never reach this component. The parent reads the (possibly
 * edited) HTML back through `liveRef`, which names the item it belongs to so
 * the parent can never pair one item's id with another pane's content.
 *
 * The editor's content lives ONLY here. The parent must read it through
 * `liveRef` and store it before doing anything that unmounts this component.
 */
export function ClipboardPane({
  itemId,
  html,
  sourceLabel,
  sourceFormat,
  liveRef,
  onReset,
}: {
  itemId: string
  html: string
  sourceLabel: string
  /** The format the document was read from (the toolbar hides inserts for code listings). */
  sourceFormat?: string
  liveRef: MutableRefObject<(() => LiveEdit) | null>
  onReset: () => void
}): React.JSX.Element {
  const [stats, setStats] = useState(() => computeDocStats(html))
  const [sourceMode, setSourceMode] = useState(false)
  const [sourceText, setSourceText] = useState(html)

  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    content: html,
    autofocus: false,
    editorProps: {
      handlePaste: (view, event) => {
        const plain = event.clipboardData?.getData('text/plain') ?? ''
        const rich = event.clipboardData?.getData('text/html') ?? ''
        if (view.state.selection.$from.parent.type.spec.code || !clearlyMarkdown(plain) || shouldUseHtmlFlavor(rich, plain)) return false
        window.api.textToHtml(plain, 'md').then(
          (hub) => {
            if (!view.isDestroyed) view.pasteHTML(hub)
          },
          () => {
            if (!view.isDestroyed) view.pasteText(plain)
          },
        )
        return true
      },
    },
    onCreate: ({ editor: e }) => {
      if (!e.isDestroyed) {
        focusAtStart(e)
        setStats(computeDocStats(e.getHTML()))
      }
    },
    onUpdate: ({ editor: e }) => {
      if (!e.isDestroyed) setStats(computeDocStats(e.getHTML()))
    },
  })

  useEffect(() => {
    liveRef.current = () => ({ id: itemId, html: sourceMode ? sourceText : (editor?.getHTML() ?? html) })
    return () => {
      liveRef.current = null
    }
  }, [editor, html, itemId, liveRef, sourceMode, sourceText])

  function toggleSourceMode(): void {
    if (!sourceMode) {
      const current = editor?.getHTML() ?? html
      setSourceText(current)
      setSourceMode(true)
    } else {
      if (editor && !editor.isDestroyed) {
        editor.commands.setContent(sourceText)
        setStats(computeDocStats(sourceText))
      }
      setSourceMode(false)
    }
  }

  const statItems = formatDocStats(stats)

  return (
    <div className="card clip-pane">
      <div className="card__row">
        <span className="card__label">Input</span>
        <span className="card__name">{sourceLabel}</span>
        <button type="button" className="btn btn--mini" onClick={toggleSourceMode} title={sourceMode ? 'Switch back to rich editor' : 'View/edit raw HTML source'}>
          {sourceMode ? 'Rich' : 'Source'}
        </button>
        <button className="btn btn--ghost" onClick={onReset}>
          Change
        </button>
      </div>
      {!sourceMode && <EditorToolbar editor={editor} sourceFormat={sourceFormat} />}
      {sourceMode ? (
        <textarea
          className="clip-pane__source"
          aria-label="HTML source"
          value={sourceText}
          onChange={(e) => {
            setSourceText(e.target.value)
            setStats(computeDocStats(e.target.value))
          }}
        />
      ) : (
        <EditorContent editor={editor} className="clip-pane__editor" />
      )}
      <div className="clip-pane__status" aria-label="Document summary">
        {statItems.map((item, idx) => (
          <span key={item} className={idx >= 2 ? 'clip-pane__status-pill' : undefined}>
            {idx === 1 ? `· ${item}` : item}
          </span>
        ))}
      </div>
    </div>
  )
}
