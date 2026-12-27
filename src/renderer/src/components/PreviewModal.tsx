import { useEffect } from 'react'
import type { PreviewResult } from '../../../preload/types'
import { IconClose } from './editor-icons'

/**
 * In-app preview dialog for converted output before saving:
 *   - PDF / AZW4: rasterized PNG page images (`img-src 'self' data:` — no blob iframe or plugin required)
 *   - HTML / EPUB / reveal.js: fully sandboxed (`sandbox=""`) script-free `srcDoc` iframe
 *   - Text / Markdown / CSV / JSON: scrollable read-only `<pre>`
 */
export function PreviewModal({
  preview,
  title,
  onClose,
}: {
  preview: PreviewResult
  title: string
  onClose: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="preview-backdrop" role="dialog" aria-modal="true" aria-label={`Preview: ${title}`}>
      <div className="preview-modal">
        <header className="preview-modal__head">
          <h2>Preview — {title}</h2>
          <button type="button" className="btn btn--icon btn--ghost" aria-label="Close preview" onClick={onClose}>
            <IconClose />
          </button>
        </header>
        {preview.notes && preview.notes.length > 0 && (
          <div className="preview-modal__notes">
            {preview.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        )}
        <div className={`preview-modal__body${preview.kind === 'pages' ? ' preview-modal__body--pages' : ''}`}>
          {preview.kind === 'pages' && (
            <div className="preview-modal__pages">
              {preview.pages.length < preview.totalPages && (
                <p className="preview-modal__cap">
                  Showing first {preview.pages.length} of {preview.totalPages} pages — save the file to view all pages.
                </p>
              )}
              {preview.pages.map((src, i) => (
                <figure key={i} className="preview-modal__page">
                  <img src={src} alt={`Page ${i + 1} of ${preview.totalPages}`} />
                  <figcaption className="preview-modal__page-label">
                    Page {i + 1} of {preview.totalPages}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {preview.kind === 'html' && (
            <iframe
              className="preview-modal__frame"
              title={`Preview of ${title}`}
              sandbox=""
              srcDoc={preview.data}
            />
          )}
          {preview.kind === 'text' && <pre className="preview-modal__text">{preview.data}</pre>}
        </div>
      </div>
    </div>
  )
}
