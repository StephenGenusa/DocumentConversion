import { useState } from 'react'
import type { SaveResult } from '../../../preload/types'
import { formatBytes } from '../../../core/output-meta'
import { findLanguage } from '../../../ocr/languages'
import { IconAlertTriangle, IconCheckCircle, IconClipboard, IconLightbulb, IconStopCircle } from './editor-icons'

export function ResultView({
  result,
  ocrLanguage,
  onDone,
  onOcrRetry,
  onPasswordRetry,
}: {
  result: SaveResult
  ocrLanguage?: string
  onDone: () => void
  onOcrRetry?: () => void
  onPasswordRetry?: (password: string) => void
}): React.JSX.Element {
  const [password, setPassword] = useState('')
  if (result.status === 'saved') {
    const pills: string[] = []
    if (result.bytes !== undefined) pills.push(formatBytes(result.bytes))
    if (result.pages !== undefined) pills.push(`${result.pages} ${result.pages === 1 ? 'page' : 'pages'}`)
    if (result.slides !== undefined) pills.push(`${result.slides} ${result.slides === 1 ? 'slide' : 'slides'}`)

    return (
      <div className="result result--ok" role="status" aria-live="polite">
        <p className="result__summary">
          <span className="result__icon result__icon--ok">
            <IconCheckCircle />
          </span>
          <span>
            Saved to <code>{result.path}</code>
            {result.paths && result.paths.length > 1
              ? ` (+${result.paths.length - 1} more table file${result.paths.length > 2 ? 's' : ''})`
              : ''}
          </span>
        </p>
        {pills.length > 0 && (
          <div className="result__meta">
            {pills.map((pill) => (
              <span key={pill} className="result__pill">
                {pill}
              </span>
            ))}
          </div>
        )}
        {result.advice && (
          <p className="result__advice">
            <IconLightbulb />
            <span>Tip: {result.advice}. Choose that page and orientation and convert again.</span>
          </p>
        )}
        {result.notes?.map((note) => (
          <p key={note} className="result__note">
            {note}
            {/[.!?]$/.test(note) ? '' : '.'}
          </p>
        ))}
        <div className="result__actions">
          <button className="btn btn--primary" onClick={() => window.api.openPath(result.path)}>
            Open
          </button>
          <button className="btn" onClick={() => window.api.reveal(result.path)}>
            Show in folder
          </button>
          <button className="btn btn--ghost" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    )
  }
  if (result.status === 'copied') {
    return (
      <div className="result result--ok" role="status" aria-live="polite">
        <p className="result__summary">
          <span className="result__icon result__icon--ok">
            <IconClipboard />
          </span>
          <span>
            Copied to clipboard — paste it wherever you need it.
            {result.totalParts && result.totalParts > 1
              ? ` (table 1 of ${result.totalParts} — save to get all tables)`
              : ''}
          </span>
        </p>
        {result.notes?.map((note) => (
          <p key={note} className="result__note">
            {note}
            {/[.!?]$/.test(note) ? '' : '.'}
          </p>
        ))}
        <div className="result__actions">
          <button className="btn btn--ghost" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    )
  }
  if (result.status === 'error') {
    const scanned = result.code === 'scanned-pdf'
    const needsPassword = result.code === 'password-required' || result.code === 'wrong-password'
    const ocrLanguageName = findLanguage(ocrLanguage ?? 'eng')?.name ?? 'English'
    return (
      <div className="result result--err" role="alert">
        <p className="result__summary">
          <span className="result__icon result__icon--err">
            <IconAlertTriangle />
          </span>
          <span>
            {scanned ? 'This PDF appears to be scanned — there is no text layer to convert.' : result.message}
          </span>
        </p>
        {needsPassword && onPasswordRetry && (
          <form
            className="result__password"
            onSubmit={(e) => {
              e.preventDefault()
              if (password) onPasswordRetry(password)
            }}
          >
            <input
              type="password"
              aria-label="PDF password"
              placeholder="Enter PDF password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn--primary" disabled={!password}>
              Unlock &amp; retry
            </button>
          </form>
        )}
        <div className="result__actions">
          {scanned && onOcrRetry && (
            <button className="btn btn--primary" onClick={onOcrRetry}>
              Run OCR ({ocrLanguageName})
            </button>
          )}
          <button className="btn btn--ghost" onClick={onDone}>
            Back
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="result">
      <p className="result__summary">
        <span className="result__icon result__icon--muted">
          <IconStopCircle />
        </span>
        <span>Save canceled.</span>
      </p>
      <div className="result__actions">
        <button className="btn btn--ghost" onClick={onDone}>
          Back
        </button>
      </div>
    </div>
  )
}
